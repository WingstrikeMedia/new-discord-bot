import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { db } from '../../database/index.js';
import { isModuleEnabled } from '../../services/guild-settings.js';

export const data = new SlashCommandBuilder()
  .setName('poll')
  .setDescription('Create and manage quick polls.')
  .addSubcommand(sub => sub.setName('create').setDescription('Create a poll with up to four options.')
    .addStringOption(option => option.setName('question').setDescription('Poll question').setRequired(true).setMaxLength(240))
    .addStringOption(option => option.setName('option1').setDescription('First option').setRequired(true).setMaxLength(80))
    .addStringOption(option => option.setName('option2').setDescription('Second option').setRequired(true).setMaxLength(80))
    .addStringOption(option => option.setName('option3').setDescription('Third option').setMaxLength(80))
    .addStringOption(option => option.setName('option4').setDescription('Fourth option').setMaxLength(80)))
  .addSubcommand(sub => sub.setName('close').setDescription('Close a poll by its short ID.')
    .addStringOption(option => option.setName('id').setDescription('First 8 characters of the poll ID').setRequired(true).setMinLength(4).setMaxLength(36)));

export function buildPollEmbed(id, question, options) {
  const counts = db.prepare('SELECT option_index,COUNT(*) votes FROM poll_votes WHERE poll_id=? GROUP BY option_index').all(id);
  const total = counts.reduce((sum, row) => sum + row.votes, 0);
  const lines = options.map((label, index) => {
    const votes = counts.find(row => row.option_index === index)?.votes || 0;
    return `**${index + 1}. ${label}** — ${votes} (${total ? Math.round(votes / total * 100) : 0}%)`;
  });
  return new EmbedBuilder().setTitle(question).setDescription(lines.join('\n'))
    .setFooter({ text: `Poll ID: ${id.slice(0, 8)} · ${total} vote(s)` });
}

export function buildPollComponents(id, options, disabled = false) {
  const row = new ActionRowBuilder().addComponents([
    ...options.map((label, index) => new ButtonBuilder().setCustomId(`poll:${id}:${index}`).setLabel(label).setStyle(ButtonStyle.Primary).setDisabled(disabled)),
    new ButtonBuilder().setCustomId(`poll:close:${id}`).setLabel('Close Poll').setStyle(ButtonStyle.Danger).setDisabled(disabled)
  ]);
  return [row];
}

export async function execute(interaction) {
  if (!interaction.inGuild()) return interaction.reply({ content: 'Polls can only be used in a server.', ephemeral: true });
  if (!isModuleEnabled(interaction.guildId, 'polls')) return interaction.reply({ content: 'The Polls module is disabled for this server. Enable it in the dashboard first.', ephemeral: true });
  const subcommand = interaction.options.getSubcommand();
  if (subcommand === 'close') {
    const input = interaction.options.getString('id', true).toLowerCase();
    const matches = db.prepare('SELECT * FROM polls WHERE guild_id=? AND lower(id) LIKE ?').all(interaction.guildId, `${input}%`);
    if (!matches.length) return interaction.reply({ content: 'Poll not found in this server.', ephemeral: true });
    if (matches.length > 1) return interaction.reply({ content: 'That short ID matches multiple polls. Enter more characters.', ephemeral: true });
    const poll = matches[0];
    if (poll.creator_id !== interaction.user.id && !interaction.memberPermissions?.has('ManageGuild')) return interaction.reply({ content: 'Only the creator or a server manager can close this poll.', ephemeral: true });
    if (poll.status === 'closed') return interaction.reply({ content: 'This poll is already closed.', ephemeral: true });
    db.prepare("UPDATE polls SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=?").run(poll.id);
    const options = JSON.parse(poll.options_json);
    if (poll.message_id) {
      const message = await interaction.channel.messages.fetch(poll.message_id).catch(() => null);
      if (message) await message.edit({ embeds: [buildPollEmbed(poll.id, poll.question, options)], components: buildPollComponents(poll.id, options, true) }).catch(() => {});
    }
    return interaction.reply({ content: `Poll ${poll.id.slice(0, 8)} has been closed.`, ephemeral: true });
  }

  const question = interaction.options.getString('question', true);
  const options = [1,2,3,4].map(number => interaction.options.getString(`option${number}`)).filter(Boolean);
  if (new Set(options.map(value => value.toLocaleLowerCase())).size !== options.length) return interaction.reply({ content: 'Each option must be unique.', ephemeral: true });
  const id = randomUUID();
  db.prepare('INSERT INTO polls(id,guild_id,channel_id,creator_id,question,options_json) VALUES(?,?,?,?,?,?)').run(id, interaction.guildId, interaction.channelId, interaction.user.id, question, JSON.stringify(options));
  await interaction.reply({ embeds: [buildPollEmbed(id, question, options)], components: buildPollComponents(id, options) });
  const message = await interaction.fetchReply();
  db.prepare('UPDATE polls SET message_id=? WHERE id=?').run(message.id, id);
}
