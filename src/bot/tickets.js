import '../services/ticket-schema.js';
import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionsBitField } from 'discord.js';
import { db } from '../database/index.js';
import { isModuleEnabled } from '../services/guild-settings.js';
import { recordModerationActivity } from '../services/moderation-activity.js';

const F = PermissionsBitField.Flags;
const ticketButtons = (id, closed = false) => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(closed ? `ticket:reopen:${id}` : `ticket:claim:${id}`).setLabel(closed ? 'Reopen ticket' : 'Claim ticket').setStyle(closed ? ButtonStyle.Success : ButtonStyle.Primary),
  new ButtonBuilder().setCustomId(`ticket:${closed ? 'delete' : 'close'}:${id}`).setLabel(closed ? 'Delete ticket' : 'Close ticket').setStyle(ButtonStyle.Danger)
);

async function createTicket(interaction, categoryId = null) {
  if (!isModuleEnabled(interaction.guildId, 'tickets')) return interaction.reply({ content: 'The Tickets module is disabled. Enable it in the dashboard first.', ephemeral: true });
  const settings = db.prepare('SELECT * FROM ticket_settings WHERE guild_id=?').get(interaction.guildId);
  if (!settings) return interaction.reply({ content: 'Tickets have not been configured by this server’s administrators yet.', ephemeral: true });
  const ticketCategory = categoryId ? db.prepare('SELECT * FROM ticket_categories WHERE id=? AND guild_id=?').get(categoryId, interaction.guildId) : null;
  if (categoryId && !ticketCategory) return interaction.reply({ content: 'This ticket category is no longer available.', ephemeral: true });
  const existing = db.prepare("SELECT channel_id FROM tickets WHERE guild_id=? AND user_id=? AND status='open'").get(interaction.guildId, interaction.user.id);
  if (existing) return interaction.reply({ content: `You already have an open ticket: <#${existing.channel_id}>.`, ephemeral: true });
  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;
  const roles = await guild.roles.fetch();
  const supportRoles = JSON.parse(ticketCategory?.support_roles_json || settings.support_roles_json).filter(id => roles.has(id));
  const channelCategoryId = ticketCategory?.channel_category_id || settings.category_id;
  const priority = ticketCategory?.default_priority || 'normal';
  const staffRoles = roles.filter(role => role.id !== guild.id && (role.permissions.has(F.ManageChannels) || role.permissions.has(F.ManageGuild))).map(role => role.id);
  const accessRoles = [...new Set([...supportRoles, ...staffRoles])];
  const overwrites = [
    { id: guild.id, deny: [F.ViewChannel] },
    { id: interaction.user.id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory, F.AttachFiles] },
    { id: interaction.client.user.id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory, F.AttachFiles, F.EmbedLinks, F.ManageChannels] },
    ...accessRoles.map(id => ({ id, allow: [F.ViewChannel, F.SendMessages, F.ReadMessageHistory] }))
  ];
  let channel;
  try {
    channel = await guild.channels.create({
      name: `ticket-${interaction.user.username.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 18) || 'member'}`,
      type: ChannelType.GuildText,
      ...(channelCategoryId && guild.channels.cache.has(channelCategoryId) ? { parent: channelCategoryId } : {}),
      permissionOverwrites: overwrites,
      reason: `Support ticket opened by ${interaction.user.tag}`
    });
    const ticketId = randomUUID();
    db.prepare('INSERT INTO tickets(id,guild_id,channel_id,user_id,status,category_id,priority) VALUES(?,?,?,?,?,?,?)').run(ticketId, guild.id, channel.id, interaction.user.id, 'open', ticketCategory?.id || null, priority);
    recordModerationActivity({ guildId: guild.id, actorId: interaction.user.id, targetId: interaction.user.id, action: 'ticket_opened', reason: 'Opened a support ticket', source: 'ticket', metadata: { ticketId, channelId: channel.id, categoryId: ticketCategory?.id || null, categoryName: ticketCategory?.name || 'General', priority } });
    const embedColor = /^#[0-9a-f]{6}$/i.test(ticketCategory?.color || '') ? Number.parseInt(ticketCategory.color.slice(1),16) : 0x3986E8;
    const embed = new EmbedBuilder().setColor(embedColor).setTitle(ticketCategory?.name || settings.title || 'Support ticket')
      .setDescription((ticketCategory?.description || settings.description || 'Please describe how our team can help. A support team member will be with you shortly.').slice(0,4000))
      .addFields({ name: 'Opened by', value: `<@${interaction.user.id}>`, inline: true }, { name: 'Ticket', value: ticketId.slice(0,8), inline: true }, { name: 'Priority', value: priority.toUpperCase(), inline: true }).setTimestamp();
    await channel.send({ content: `<@${interaction.user.id}> ${supportRoles.map(id => `<@&${id}>`).join(' ')}`.trim(), embeds: [embed], components: [ticketButtons(ticketId)], allowedMentions: { users: [interaction.user.id], roles: supportRoles } });
    await interaction.editReply({ content: `Your ticket has been created: <#${channel.id}>.` });
  } catch (error) {
    if (channel) await channel.delete('Ticket creation failed').catch(() => {});
    console.error('Ticket creation failed:', error);
    await interaction.editReply({ content: 'Could not create your ticket. Please contact a server administrator.' });
  }
}

function isStaff(member, supportRoles) {
  return member.permissions.has(F.ManageChannels) || member.permissions.has(F.ManageGuild) || supportRoles.some(id => member.roles.cache.has(id));
}

async function sendTranscript(guild, settings, ticket, channel) {
  if (!settings?.transcript_channel_id) return;
  const destination = await guild.channels.fetch(settings.transcript_channel_id).catch(() => null);
  if (!destination?.isTextBased()) return;
  const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
  if (!messages) return;
  const lines = [...messages.values()].reverse().map(message => {
    const stamp = message.createdAt.toISOString();
    const content = (message.content || message.embeds.map(embed => embed.title || embed.description || '[embed]').join(' ') || '[attachment/interaction]').replace(/\s+/g, ' ');
    const attachments = [...message.attachments.values()].map(item => item.url).join(' ');
    return `[${stamp}] ${message.author?.tag || 'Unknown'}: ${content}${attachments ? ` | Attachments: ${attachments}` : ''}`;
  });
  const transcript = lines.join('\n') || 'No messages recorded.';
  const file = new AttachmentBuilder(Buffer.from(transcript, 'utf8'), { name: `ticket-${channel.id}-transcript.txt` });
  const embed = new EmbedBuilder().setColor(0x718096).setTitle(`Ticket transcript · ${channel.name}`)
    .addFields({ name: 'Ticket owner', value: `<@${ticket.user_id}>`, inline: true }, { name: 'Closed by', value: `<@${ticket.closed_by || '0'}>`, inline: true }, { name: 'Messages included', value: String(messages.size), inline: true }).setTimestamp();
  await destination.send({ embeds: [embed], files: [file], allowedMentions: { parse: [] } }).catch(error => console.warn('Ticket transcript delivery failed:', error.message));
}

export async function handleTicketInteraction(interaction) {
  if (!interaction.isButton() || !interaction.customId.startsWith('ticket:')) return false;
  const [, action, ticketId] = interaction.customId.split(':');
  if (action === 'create') { await createTicket(interaction, ticketId || null); return true; }
  const ticket = db.prepare('SELECT * FROM tickets WHERE id=? AND guild_id=?').get(ticketId, interaction.guildId);
  if (!ticket) { await interaction.reply({ content: 'This ticket is no longer available.', ephemeral: true }); return true; }
  const settings = db.prepare('SELECT * FROM ticket_settings WHERE guild_id=?').get(interaction.guildId);
  const member = await interaction.guild.members.fetch(interaction.user.id);
  const supportRoles = settings ? JSON.parse(settings.support_roles_json) : [];
  const staff = isStaff(member, supportRoles);
  const channel = await interaction.guild.channels.fetch(ticket.channel_id).catch(() => null);
  if (!channel) { db.prepare("UPDATE tickets SET status='deleted' WHERE id=?").run(ticket.id); await interaction.reply({ content: 'The ticket channel no longer exists.', ephemeral: true }); return true; }
  if (action === 'claim') {
    if (!staff) { await interaction.reply({ content: 'Only the configured support team can claim tickets.', ephemeral: true }); return true; }
    if (ticket.status !== 'open') { await interaction.reply({ content: 'This ticket is not open.', ephemeral: true }); return true; }
    db.prepare('UPDATE tickets SET claimed_by=? WHERE id=?').run(interaction.user.id, ticket.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: ticket.user_id, action: 'ticket_claimed', reason: 'Claimed support ticket', source: 'ticket', metadata: { ticketId: ticket.id, channelId: channel.id } });
    await interaction.reply({ content: `This ticket is now claimed by <@${interaction.user.id}>.` });
    return true;
  }
  if (action === 'close') {
    if (ticket.user_id !== interaction.user.id && !staff) { await interaction.reply({ content: 'Only the ticket owner or support team can close this ticket.', ephemeral: true }); return true; }
    if (ticket.status !== 'open') { await interaction.reply({ content: 'This ticket is already closed.', ephemeral: true }); return true; }
    db.prepare("UPDATE tickets SET status='closed',closed_by=?,closed_at=CURRENT_TIMESTAMP WHERE id=?").run(interaction.user.id, ticket.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: ticket.user_id, action: 'ticket_closed', reason: 'Closed support ticket', source: 'ticket', metadata: { ticketId: ticket.id, channelId: channel.id, bySupport: staff } });
    await channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: false }, 'Ticket closed');
    await channel.setName(`closed-${channel.name}`.slice(0,100)).catch(() => {});
    await interaction.message.edit({ components: [ticketButtons(ticket.id, true)] });
    const categoryTranscript = ticket.category_id ? db.prepare('SELECT transcript_channel_id FROM ticket_categories WHERE id=? AND guild_id=?').get(ticket.category_id, ticket.guild_id) : null;
    await sendTranscript(interaction.guild, { ...settings, transcript_channel_id: categoryTranscript?.transcript_channel_id || settings?.transcript_channel_id }, { ...ticket, closed_by: interaction.user.id }, channel);
    await interaction.reply({ content: 'Ticket closed. The transcript was sent if a transcript channel is configured.', ephemeral: true });
    return true;
  }
  if (action === 'reopen') {
    if (!staff) { await interaction.reply({ content: 'Only the support team can reopen tickets.', ephemeral: true }); return true; }
    if (ticket.status !== 'closed') { await interaction.reply({ content: 'This ticket is not closed.', ephemeral: true }); return true; }
    const anotherOpen = db.prepare("SELECT channel_id FROM tickets WHERE guild_id=? AND user_id=? AND status='open' AND id<>?").get(ticket.guild_id, ticket.user_id, ticket.id);
    if (anotherOpen) { await interaction.reply({ content: `This member already has another open ticket: <#${anotherOpen.channel_id}>. Close it before reopening this one.`, ephemeral: true }); return true; }
    db.prepare("UPDATE tickets SET status='open',closed_by=NULL,closed_at=NULL WHERE id=?").run(ticket.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: ticket.user_id, action: 'ticket_reopened', reason: 'Reopened support ticket', source: 'ticket', metadata: { ticketId: ticket.id, channelId: channel.id } });
    await channel.permissionOverwrites.edit(ticket.user_id, { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true }, 'Ticket reopened');
    await channel.setName(channel.name.replace(/^closed-/, '').slice(0,100)).catch(() => {});
    await interaction.message.edit({ components: [ticketButtons(ticket.id)] });
    await interaction.reply({ content: 'Ticket reopened.', ephemeral: true });
    return true;
  }
  if (action === 'delete') {
    if (!staff) { await interaction.reply({ content: 'Only the support team can delete tickets.', ephemeral: true }); return true; }
    if (ticket.status !== 'closed') { await interaction.reply({ content: 'Close the ticket before deleting it.', ephemeral: true }); return true; }
    db.prepare("UPDATE tickets SET status='deleted' WHERE id=?").run(ticket.id);
    recordModerationActivity({ guildId: interaction.guildId, actorId: interaction.user.id, targetId: ticket.user_id, action: 'ticket_deleted', reason: 'Deleted closed support ticket', source: 'ticket', metadata: { ticketId: ticket.id, channelId: channel.id } });
    await interaction.reply({ content: 'Ticket channel will be deleted in a moment.', ephemeral: true });
    await channel.delete(`Ticket deleted by ${interaction.user.tag}`).catch(() => {});
    return true;
  }
  await interaction.reply({ content: 'Unknown ticket action.', ephemeral: true });
  return true;
}
