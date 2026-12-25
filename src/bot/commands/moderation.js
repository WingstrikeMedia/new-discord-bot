import { EmbedBuilder, SlashCommandBuilder, PermissionsBitField } from 'discord.js';
import { db } from '../../database/index.js';
import { isModuleEnabled } from '../../services/guild-settings.js';
import { recordModerationActivity } from '../../services/moderation-activity.js';

const F = PermissionsBitField.Flags;
const permissionFor = {
  warn: F.ModerateMembers,
  timeout: F.ModerateMembers,
  kick: F.KickMembers,
  ban: F.BanMembers,
  warnings: F.ModerateMembers,
  'clear-warnings': F.ManageGuild
};

export function parseDuration(value) {
  const match = /^(\d+)(s|m|h|d|w)$/i.exec(String(value || '').trim());
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[match[2].toLowerCase()];
  const duration = amount * unit;
  return Number.isSafeInteger(duration) && duration > 0 && duration <= 28 * 86400000 ? duration : null;
}

export const data = new SlashCommandBuilder()
  .setName('mod')
  .setDescription('Moderation tools and member warning history.')
  .addSubcommand(s => s.setName('warn').setDescription('Record a warning for a member.')
    .addUserOption(o => o.setName('user').setDescription('Member to warn').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the warning').setRequired(true).setMaxLength(500)))
  .addSubcommand(s => s.setName('timeout').setDescription('Temporarily prevent a member from chatting.')
    .addUserOption(o => o.setName('user').setDescription('Member to timeout').setRequired(true))
    .addStringOption(o => o.setName('duration').setDescription('Duration, e.g. 10m, 2h, 7d (max 28d)').setRequired(true).setMaxLength(8))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the timeout').setRequired(true).setMaxLength(500)))
  .addSubcommand(s => s.setName('kick').setDescription('Remove a member from the server.')
    .addUserOption(o => o.setName('user').setDescription('Member to kick').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the kick').setRequired(true).setMaxLength(500)))
  .addSubcommand(s => s.setName('ban').setDescription('Ban a member from the server.')
    .addUserOption(o => o.setName('user').setDescription('Member to ban').setRequired(true))
    .addStringOption(o => o.setName('reason').setDescription('Reason for the ban').setRequired(true).setMaxLength(500)))
  .addSubcommand(s => s.setName('warnings').setDescription('View a member’s recent warnings.')
    .addUserOption(o => o.setName('user').setDescription('Member whose warnings to view').setRequired(true)))
  .addSubcommand(s => s.setName('clear-warnings').setDescription('Clear all warnings for a member.')
    .addUserOption(o => o.setName('user').setDescription('Member whose warnings to clear').setRequired(true)));

async function logCase(guild, record) {
  const settings = db.prepare('SELECT log_channel_id FROM moderation_settings WHERE guild_id=?').get(guild.id);
  if (!settings?.log_channel_id) return;
  const channel = await guild.channels.fetch(settings.log_channel_id).catch(() => null);
  if (!channel?.isTextBased()) return;
  const embed = new EmbedBuilder().setColor(record.action === 'ban' ? 0xD83C3E : record.action === 'warn' ? 0xE0A12E : 0x3986E8)
    .setTitle(`Moderation · ${record.action.toUpperCase()}`)
    .addFields(
      { name: 'Member', value: `<@${record.target_id}> (\`${record.target_id}\`)`, inline: true },
      { name: 'Moderator', value: `<@${record.moderator_id}>`, inline: true },
      { name: 'Case', value: `#${record.id}`, inline: true },
      { name: 'Reason', value: record.reason.slice(0, 1024) }
    ).setTimestamp(new Date());
  if (record.duration) embed.addFields({ name: 'Duration', value: record.duration, inline: true });
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } }).catch(error => console.warn('Moderation log delivery failed:', error.message));
}

function saveCase(guild, moderator, target, action, reason, duration = null) {
  const expiresAt = duration ? new Date(Date.now() + duration).toISOString() : null;
  const result = db.prepare('INSERT INTO moderation_cases(guild_id,target_id,moderator_id,action,reason,duration_ms,expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(guild.id, target.id, moderator.id, action, reason, duration, expiresAt);
  const record = db.prepare('SELECT * FROM moderation_cases WHERE id=?').get(result.lastInsertRowid);
  recordModerationActivity({ guildId: guild.id, actorId: moderator.id, targetId: target.id, action, reason, source: 'slash_command', metadata: { caseId: record.id, durationMs: duration } });
  void logCase(guild, record);
  return record;
}

export async function execute(interaction) {
  if (!interaction.inGuild()) return interaction.reply({ content: 'Moderation commands can only be used in a server.', ephemeral: true });
  if (!isModuleEnabled(interaction.guildId, 'moderation')) return interaction.reply({ content: 'The Moderation module is disabled. Enable it in the dashboard first.', ephemeral: true });
  const action = interaction.options.getSubcommand();
  const requiredPermission = permissionFor[action];
  if (!interaction.memberPermissions?.has(requiredPermission)) return interaction.reply({ content: 'You do not have the Discord permission required for this action.', ephemeral: true });
  const user = interaction.options.getUser('user', true);
  if (action === 'warnings') {
    const rows = db.prepare("SELECT id,reason,moderator_id,created_at FROM moderation_cases WHERE guild_id=? AND target_id=? AND action='warn' ORDER BY id DESC LIMIT 10").all(interaction.guildId, user.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: user.id, action: 'view_warnings', reason: `Viewed warning history (${rows.length} warning(s))`, source: 'slash_command', metadata: { resultCount: rows.length } });
    const description = rows.length ? rows.map(row => `**#${row.id}** · ${row.reason.slice(0,180)}\nBy <@${row.moderator_id}> · ${row.created_at}`).join('\n\n') : 'No warnings recorded for this member.';
    return interaction.reply({ embeds: [new EmbedBuilder().setTitle(`Warnings · ${user.tag}`).setDescription(description).setColor(0xE0A12E)], ephemeral: true });
  }
  if (action === 'clear-warnings') {
    const result = db.prepare("DELETE FROM moderation_cases WHERE guild_id=? AND target_id=? AND action='warn'").run(interaction.guildId, user.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: user.id, action: 'clear_warnings', reason: `Cleared ${result.changes} warning(s)`, source: 'slash_command', metadata: { clearedCount: result.changes } });
    return interaction.reply({ content: `Cleared ${result.changes} warning(s) for <@${user.id}>.`, ephemeral: true });
  }
  const reason = action === 'timeout' ? interaction.options.getString('reason', true).trim() : action === 'warn' || action === 'kick' || action === 'ban' ? interaction.options.getString('reason', true).trim() : 'No reason provided';
  if (!reason) return interaction.reply({ content: 'A reason is required.', ephemeral: true });
  if (user.id === interaction.user.id || user.id === interaction.client.user.id || user.id === interaction.guild.ownerId) return interaction.reply({ content: 'You cannot moderate yourself, the bot, or the server owner.', ephemeral: true });
  const member = await interaction.guild.members.fetch(user.id).catch(() => null);
  if (!member) return interaction.reply({ content: 'That user is not currently a member of this server.', ephemeral: true });
  const [botMember, moderatorMember] = await Promise.all([interaction.guild.members.fetchMe(), interaction.guild.members.fetch(interaction.user.id)]);
  const botPermission = action === 'timeout' ? F.ModerateMembers : action === 'kick' ? F.KickMembers : action === 'ban' ? F.BanMembers : null;
  if (botPermission && !botMember.permissions.has(botPermission)) return interaction.reply({ content: 'The bot is missing the Discord permission required for this action.', ephemeral: true });
  if (member.roles.highest.position >= moderatorMember.roles.highest.position && interaction.guild.ownerId !== interaction.user.id) return interaction.reply({ content: 'Your highest role must be above the target member’s highest role.', ephemeral: true });
  if (action !== 'warn' && member.roles.highest.position >= botMember.roles.highest.position) return interaction.reply({ content: 'The bot’s highest role must be above the target member’s highest role.', ephemeral: true });
  let duration = null;
  if (action === 'timeout') {
    duration = parseDuration(interaction.options.getString('duration', true));
    if (!duration) return interaction.reply({ content: 'Invalid duration. Use 10m, 2h, 7d or 4w (maximum 28 days).', ephemeral: true });
    await member.timeout(duration, reason);
  } else if (action === 'kick') await member.kick(reason);
  else if (action === 'ban') await interaction.guild.members.ban(user.id, { reason });
  const record = saveCase(interaction.guild, interaction.user, user, action, reason, duration);
  return interaction.reply({ content: `Recorded moderation case **#${record.id}**: **${action}** for <@${user.id}>.\nReason: ${reason}`, ephemeral: true });
}
