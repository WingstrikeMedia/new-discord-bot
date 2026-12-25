import { AuditLogEvent, Client, Events, GatewayIntentBits, PermissionsBitField } from 'discord.js';
import { config } from '../config.js';
import { ensureGuild } from '../services/guild-settings.js';
import { commandMap } from './commands/index.js';
import { buildPollEmbed, buildPollComponents } from './commands/poll.js';
import { openSurveyModal, submitSurveyModal } from './commands/survey.js';
import { db } from '../database/index.js';
import { handleTicketInteraction } from './tickets.js';
import { recordModerationActivity } from '../services/moderation-activity.js';

export const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration] });

client.once(Events.ClientReady, c => {
  console.log(`Discord bot ready: ${c.user.tag}`);
  for (const guild of c.guilds.cache.values()) ensureGuild(guild);
});
client.on(Events.GuildCreate, guild => ensureGuild(guild));

client.on(Events.GuildAuditLogEntryCreate, (entry, guild) => {
  try {
    const actorId = entry.executorId;
    if (!actorId || actorId === client.user?.id) return;
    const actionName = AuditLogEvent[entry.action] || `discord_audit_${entry.action}`;
    const changes = (entry.changes || []).map(change => ({
      key: change.key,
      ...(Object.hasOwn(change, 'old') ? { old: change.old } : {}),
      ...(Object.hasOwn(change, 'new') ? { new: change.new } : {})
    }));
    recordModerationActivity({
      guildId: guild.id,
      actorId,
      targetId: entry.targetId || null,
      action: actionName,
      reason: entry.reason || null,
      source: 'discord_audit',
      auditLogId: entry.id,
      metadata: {
        actionType: entry.action,
        channelId: entry.extra?.channel?.id || entry.extra?.channelId || null,
        count: Number.isInteger(entry.extra?.count) ? entry.extra.count : null,
        changes
      }
    });
  } catch (error) {
    console.error('Discord audit activity handler failed:', error);
  }
});


async function handleRoleSelection(interaction) {
  const panelId = interaction.customId.split(':')[2];
  const panel = db.prepare('SELECT * FROM role_panels WHERE id=? AND guild_id=?').get(panelId, interaction.guildId);
  if (!panel) return interaction.reply({ content: 'This role selector is no longer available.', ephemeral: true });
  const allowed = new Set(JSON.parse(panel.roles_json));
  const selected = [...new Set(interaction.values)].filter(id => allowed.has(id));
  const guild = interaction.guild;
  const member = await guild.members.fetch(interaction.user.id);
  const botMember = await guild.members.fetchMe();
  const roles = await guild.roles.fetch();
  const nextRoles = selected.map(id => roles.get(id));
  if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles) || nextRoles.some(role => !role || role.managed || role.permissions.has(PermissionsBitField.Flags.Administrator) || role.position >= botMember.roles.highest.position)) {
    return interaction.reply({ content: 'A role in this selector can no longer be assigned. Contact a server administrator.', ephemeral: true });
  }

  const previous = db.prepare('SELECT role_id FROM role_panel_selections WHERE panel_id=? AND user_id=?').all(panelId, interaction.user.id).map(row => row.role_id);
  const insertSelection = db.prepare('INSERT OR IGNORE INTO role_panel_selections(panel_id,user_id,role_id) VALUES(?,?,?)');
  const deleteSelection = db.prepare('DELETE FROM role_panel_selections WHERE panel_id=? AND user_id=?');
  const claimRole = db.prepare('INSERT OR IGNORE INTO role_panel_assignments(user_id,role_id,bot_added) VALUES(?,?,?)');
  db.transaction(() => {
    deleteSelection.run(panelId, interaction.user.id);
    for (const roleId of selected) {
      claimRole.run(interaction.user.id, roleId, member.roles.cache.has(roleId) ? 0 : 1);
      insertSelection.run(panelId, interaction.user.id, roleId);
    }
  })();

  const addIds = selected.filter(id => !member.roles.cache.has(id));
  if (addIds.length) await member.roles.add(addIds, 'Member role selector choice');
  const candidates = [...new Set(previous.filter(id => !selected.includes(id)))];
  const removeIds = [];
  for (const roleId of candidates) {
    const stillSelected = db.prepare('SELECT 1 FROM role_panel_selections WHERE user_id=? AND role_id=? LIMIT 1').get(interaction.user.id, roleId);
    if (stillSelected) continue;
    const ownership = db.prepare('SELECT bot_added FROM role_panel_assignments WHERE user_id=? AND role_id=?').get(interaction.user.id, roleId);
    if (ownership?.bot_added && member.roles.cache.has(roleId)) removeIds.push(roleId);
    db.prepare('DELETE FROM role_panel_assignments WHERE user_id=? AND role_id=?').run(interaction.user.id, roleId);
  }
  if (removeIds.length) await member.roles.remove(removeIds, 'Member role selector choice removed');
  await interaction.reply({ content: selected.length ? 'Your role selection has been updated.' : 'Your selected roles have been removed.', ephemeral: true });
}

async function handleVerification(interaction) {
  const panelId = interaction.customId.split(':')[2];
  const panel = db.prepare('SELECT * FROM verification_panels WHERE id=? AND guild_id=?').get(panelId, interaction.guildId);
  if (!panel) return interaction.reply({ content: 'This verification panel is no longer available.', ephemeral: true });
  const guild = interaction.guild;
  const member = await guild.members.fetch(interaction.user.id);
  const botMember = await guild.members.fetchMe();
  const roles = await guild.roles.fetch();
  if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return interaction.reply({ content: 'The bot needs Manage Roles permission to verify members.', ephemeral: true });
  const verified = roles.get(panel.verified_role_id);
  const unverified = panel.unverified_role_id ? roles.get(panel.unverified_role_id) : null;
  if (!verified || verified.managed || verified.permissions.has(PermissionsBitField.Flags.Administrator) || verified.position >= botMember.roles.highest.position || (unverified && (unverified.managed || unverified.position >= botMember.roles.highest.position))) {
    return interaction.reply({ content: 'The verification roles are no longer assignable. Contact a server administrator.', ephemeral: true });
  }
  await member.roles.add(verified, 'Accepted server rules');
  if (unverified && member.roles.cache.has(unverified.id)) await member.roles.remove(unverified, 'Rules accepted');
  db.prepare('INSERT INTO verification_acceptances(panel_id,user_id,accepted_version) VALUES(?,?,?) ON CONFLICT(panel_id,user_id) DO UPDATE SET accepted_version=excluded.accepted_version,accepted_at=CURRENT_TIMESTAMP').run(panelId, interaction.user.id, panel.version);
  await interaction.reply({ content: 'Thank you. You have accepted the server rules and are now verified.', ephemeral: true });
}

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isButton() && interaction.customId.startsWith('ticket:')) {
      await handleTicketInteraction(interaction);
      return;
    }
    if (interaction.isChatInputCommand()) {
      const command = commandMap.get(interaction.commandName);
      if (command) await command.execute(interaction);
      return;
    }
    if (interaction.isStringSelectMenu() && interaction.customId.startsWith('roles:select:')) {
      await handleRoleSelection(interaction);
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('verify:accept:')) {
      await handleVerification(interaction);
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('poll:close:')) {
      const id = interaction.customId.split(':')[2];
      const poll = db.prepare('SELECT * FROM polls WHERE id=? AND guild_id=?').get(id, interaction.guildId);
      if (!poll || poll.status !== 'open') return interaction.reply({ content: 'This poll is already closed or unavailable.', ephemeral: true });
      if (poll.creator_id !== interaction.user.id && !interaction.memberPermissions?.has('ManageGuild')) return interaction.reply({ content: 'Only the poll creator or a server manager can close this poll.', ephemeral: true });
      db.prepare("UPDATE polls SET status='closed',closed_at=CURRENT_TIMESTAMP WHERE id=?").run(id);
      const options = JSON.parse(poll.options_json);
      await interaction.update({ embeds: [buildPollEmbed(id, poll.question, options)], components: buildPollComponents(id, options, true) });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('poll:')) {
      const [, id, indexText] = interaction.customId.split(':');
      const poll = db.prepare('SELECT * FROM polls WHERE id=? AND status=?').get(id, 'open');
      if (!poll) return interaction.reply({ content: 'This poll is closed or unavailable.', ephemeral: true });
      const options = JSON.parse(poll.options_json);
      const index = Number(indexText);
      if (!Number.isInteger(index) || index < 0 || index >= options.length) return interaction.reply({ content: 'Invalid poll option.', ephemeral: true });
      db.prepare(`INSERT INTO poll_votes(poll_id,user_id,option_index) VALUES(?,?,?) ON CONFLICT(poll_id,user_id) DO UPDATE SET option_index=excluded.option_index,created_at=CURRENT_TIMESTAMP`).run(id, interaction.user.id, index);
      await interaction.update({ embeds: [buildPollEmbed(id, poll.question, options)] });
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith('survey:respond:')) {
      await openSurveyModal(interaction, interaction.customId.split(':')[2]);
      return;
    }
    if (interaction.isModalSubmit() && interaction.customId.startsWith('survey:submit:')) {
      await submitSurveyModal(interaction, interaction.customId.split(':')[2]);
    }
  } catch (error) {
    console.error('Interaction error:', error);
    const payload = { content: 'Something went wrong while processing that interaction.', ephemeral: true };
    if (interaction.replied || interaction.deferred) await interaction.followUp(payload).catch(() => {});
    else await interaction.reply(payload).catch(() => {});
  }
});

export async function startBot() { await client.login(config.token); }
