import '../services/ticket-schema.js';
import express from 'express';
import session from 'express-session';
import { SQLiteSessionStore } from './sqlite-session-store.js';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import { ActionRowBuilder, StringSelectMenuBuilder, EmbedBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField, ChannelType, WebhookClient } from 'discord.js';
import { config } from '../config.js';
import { db } from '../database/index.js';
import { modules } from '../modules/registry.js';
import { getGuildModules, setModuleEnabled, ensureGuild } from '../services/guild-settings.js';
import { client } from '../bot/client.js';
import { encryptWebhookToken, decryptWebhookToken } from '../services/webhook-secrets.js';
import { recordModerationActivity } from '../services/moderation-activity.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(dirname, '../../data');
export const app = express();

app.set('trust proxy', config.nodeEnv === 'production' ? 1 : false);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(session({
  store: new SQLiteSessionStore(path.join(dataDir, 'sessions.sqlite')),
  name: 'community_bot_session',
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    maxAge: 7 * 86400000
  }
}));
app.use(express.static(path.resolve(dirname, '../../public')));

function requireLogin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

function oauthUrl(state) {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'identify guilds',
    state
  });
  return `https://discord.com/oauth2/authorize?${params}`;
}

function inviteUrl(guildId) {
  const params = new URLSearchParams({
    client_id: config.clientId,
    permissions: config.botPermissions,
    scope: 'bot applications.commands'
  });
  if (guildId) {
    params.set('guild_id', guildId);
    params.set('disable_guild_select', 'true');
  }
  return `https://discord.com/oauth2/authorize?${params}`;
}

async function discordRequest(url, options = {}) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Discord API returned ${response.status}`);
  return response.json();
}

function manageableGuilds(req) {
  const botGuildIds = new Set(client.guilds.cache.keys());
  return (req.session.guilds || []).filter((guild) => {
    const permissions = BigInt(guild.permissions);
    const canManage = (permissions & 0x8n) === 0x8n || (permissions & 0x20n) === 0x20n;
    return canManage && botGuildIds.has(guild.id);
  });
}

app.get('/health', (_req, res) => res.json({
  status: 'ok',
  botReady: client.isReady(),
  guilds: client.guilds.cache.size
}));

app.get('/invite', (_req, res) => res.redirect(inviteUrl()));
app.get('/invite/:guildId', (req, res) => res.redirect(inviteUrl(req.params.guildId)));

app.get('/login', (req, res) => {
  const state = randomBytes(24).toString('hex');
  req.session.oauthState = state;
  res.redirect(oauthUrl(state));
});

app.get('/auth/discord/callback', async (req, res) => {
  try {
    if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) {
      return res.status(400).send('Invalid OAuth2 state. Please start the login process again.');
    }
    delete req.session.oauthState;
    const body = new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      grant_type: 'authorization_code',
      code: String(req.query.code),
      redirect_uri: config.redirectUri
    });
    const token = await discordRequest('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
    const headers = { Authorization: `Bearer ${token.access_token}` };
    const [user, guilds] = await Promise.all([
      discordRequest('https://discord.com/api/v10/users/@me', { headers }),
      discordRequest('https://discord.com/api/v10/users/@me/guilds', { headers })
    ]);

    // Rotate the session identifier after authentication to prevent session fixation.
    await new Promise((resolve, reject) => {
      req.session.regenerate((error) => error ? reject(error) : resolve());
    });
    req.session.user = { id: user.id, username: user.username, avatar: user.avatar };
    req.session.guilds = guilds;
    res.redirect('/dashboard');
  } catch (error) {
    console.error('Discord OAuth error:', error);
    res.status(500).send('Discord login failed. Check the OAuth2 callback URL and credentials.');
  }
});

app.post('/logout', requireLogin, (req, res) => req.session.destroy(() => res.redirect('/')));
app.get('/api/me', requireLogin, (req, res) => res.json({
  user: req.session.user,
  guilds: (req.session.guilds || []).filter((guild) => { const permissions = BigInt(guild.permissions); return (permissions & 0x8n) === 0x8n || (permissions & 0x20n) === 0x20n; }).map(({ id, name, icon }) => ({ id, name, icon, botInstalled: client.guilds.cache.has(id) }))
}));

app.get('/api/guilds/:guildId/modules', requireLogin, (req, res) => {
  const guild = manageableGuilds(req).find((item) => item.id === req.params.guildId);
  if (!guild) return res.status(403).json({ error: 'The bot must be in this server, and you must have Manage Server or Administrator permission.' });
  ensureGuild({ id: guild.id, name: guild.name });
  res.json({ modules: getGuildModules(guild.id) });
});

app.patch('/api/guilds/:guildId/modules/:moduleId', requireLogin, (req, res) => {
  const guild = manageableGuilds(req).find((item) => item.id === req.params.guildId);
  const module = modules.find((item) => item.id === req.params.moduleId);
  if (!guild || !module) return res.status(403).json({ error: 'Not authorized or unknown module.' });
  if (module.status !== 'active') return res.status(409).json({ error: 'This module is not available yet.' });
  if (typeof req.body.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be a boolean.' });
  ensureGuild({ id: guild.id, name: guild.name });
  setModuleEnabled(guild.id, module.id, req.body.enabled);
  res.json({ success: true, module: module.id, enabled: req.body.enabled });
});


function requireManagedGuild(req, res, next) {
  const guild = manageableGuilds(req).find((item) => item.id === req.params.guildId);
  if (!guild) return res.status(403).json({ error: 'You must manage this server and the bot must be installed.' });
  ensureGuild({ id: guild.id, name: guild.name });
  req.managedGuild = guild;
  next();
}

const defaultMessageDesign = {
  color: '#5865F2', author: '', footer: '', thumbnailUrl: '', imageUrl: '',
  webhookName: '', webhookAvatarUrl: '', selectPlaceholder: 'Choose your roles', buttonLabel: 'I Agree'
};
function getMessageDesign(guildId, kind) {
  const row = db.prepare('SELECT design_json FROM message_designs WHERE guild_id=? AND design_kind=?').get(guildId, kind);
  try { return { ...defaultMessageDesign, ...(row ? JSON.parse(row.design_json) : {}) }; }
  catch { return { ...defaultMessageDesign }; }
}
function applyMessageDesign(embed, guildId, kind) {
  const design = getMessageDesign(guildId, kind);
  if (/^#[0-9a-f]{6}$/i.test(design.color || '')) embed.setColor(Number.parseInt(design.color.slice(1), 16));
  if (design.author) embed.setAuthor({ name: design.author.slice(0, 256) });
  if (design.footer) embed.setFooter({ text: design.footer.slice(0, 2048) });
  if (design.thumbnailUrl) embed.setThumbnail(design.thumbnailUrl);
  if (design.imageUrl) embed.setImage(design.imageUrl);
  return embed;
}

app.get('/api/guilds/:guildId/design', requireLogin, requireManagedGuild, (req, res) => {
  const kinds = ['news', 'roles', 'verification'];
  const designs = Object.fromEntries(kinds.map(kind => [kind, getMessageDesign(req.params.guildId, kind)]));
  res.json({ designs });
});

app.put('/api/guilds/:guildId/design/:kind', requireLogin, requireManagedGuild, (req, res) => {
  const { kind } = req.params;
  if (!['news', 'roles', 'verification'].includes(kind)) return res.status(404).json({ error: 'Unknown design type.' });
  const input = req.body || {};
  const textFields = ['author', 'footer', 'webhookName', 'selectPlaceholder', 'buttonLabel'];
  const urlFields = ['thumbnailUrl', 'imageUrl', 'webhookAvatarUrl'];
  if (typeof input.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(input.color)) return res.status(400).json({ error: 'Choose a valid six-digit hex color.' });
  for (const field of textFields) if (input[field] !== undefined && (typeof input[field] !== 'string' || input[field].length > (field === 'footer' ? 2048 : 256))) return res.status(400).json({ error: `Invalid ${field} value.` });
  for (const field of urlFields) if (input[field] !== undefined && (typeof input[field] !== 'string' || (input[field] && (!/^https:\/\//i.test(input[field]) || input[field].length > 500)))) return res.status(400).json({ error: `${field} must be an HTTPS URL.` });
  const design = { ...defaultMessageDesign, ...Object.fromEntries([...textFields, ...urlFields].map(field => [field, String(input[field] || '').trim()])), color: input.color };
  db.prepare(`INSERT INTO message_designs(guild_id,design_kind,design_json) VALUES(?,?,?)
    ON CONFLICT(guild_id,design_kind) DO UPDATE SET design_json=excluded.design_json,updated_at=CURRENT_TIMESTAMP`)
    .run(req.params.guildId, kind, JSON.stringify(design));
  res.json({ success: true, design });
});

app.get('/api/guilds/:guildId/community/resources', requireLogin, requireManagedGuild, async (req, res) => {
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const [roles, channels] = await Promise.all([guild.roles.fetch(), guild.channels.fetch()]);
    const botMember = await guild.members.fetchMe();
    const canManageRoles = botMember.permissions.has(PermissionsBitField.Flags.ManageRoles);
    const canManageWebhooks = botMember.permissions.has(PermissionsBitField.Flags.ManageWebhooks);
    res.json({
      canManageRoles,
      canManageWebhooks,
      roles: roles.filter(role => role.id !== guild.id && !role.managed && !role.permissions.has(PermissionsBitField.Flags.Administrator) && role.position < botMember.roles.highest.position).map(role => ({ id: role.id, name: role.name, color: role.hexColor })),
      channels: channels.filter(channel => channel && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) && channel.guildId === guild.id && channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ViewChannel)).map(channel => ({ id: channel.id, name: channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ManageWebhooks) ? channel.name : `${channel.name} (grant bot Manage Webhooks)` }))
    });
  } catch (error) {
    console.error('Community resources error:', error);
    res.status(500).json({ error: 'Could not load roles and text channels. Check the bot permissions.' });
  }
});

app.get('/api/guilds/:guildId/community', requireLogin, requireManagedGuild, (req, res) => {
  const rolePanels = db.prepare('SELECT id,channel_id,message_id,title,description,roles_json FROM role_panels WHERE guild_id=? ORDER BY created_at DESC').all(req.params.guildId).map(row => ({ ...row, roles: JSON.parse(row.roles_json) }));
  const verificationPanels = db.prepare('SELECT id,channel_id,message_id,title,rules_text,verified_role_id,unverified_role_id,version FROM verification_panels WHERE guild_id=? ORDER BY created_at DESC').all(req.params.guildId);
  res.json({ rolePanels, verificationPanels });
});

app.post('/api/guilds/:guildId/community/role-panels', requireLogin, requireManagedGuild, async (req, res) => {
  const { channelId, title, description = '', roleIds } = req.body || {};
  if (typeof channelId !== 'string' || typeof title !== 'string' || !title.trim() || !Array.isArray(roleIds) || roleIds.length < 1 || roleIds.length > 25 || new Set(roleIds).size !== roleIds.length) return res.status(400).json({ error: 'Choose a channel, title and between 1 and 25 unique roles.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(channelId);
    const botMember = await guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return res.status(403).json({ error: 'The bot needs the Manage Roles permission to publish role selectors.' });
    if (!channel?.isTextBased() || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages)) return res.status(400).json({ error: 'The bot cannot send messages in that channel.' });
    const roles = await guild.roles.fetch();
    const selected = roleIds.map(id => roles.get(id));
    if (selected.some(role => !role || role.id === guild.id || role.managed || role.permissions.has(PermissionsBitField.Flags.Administrator) || role.position >= botMember.roles.highest.position)) return res.status(400).json({ error: 'One or more selected roles cannot safely be assigned by the bot.' });
    const id = randomUUID();
    const design = getMessageDesign(guild.id, 'roles');
    const embed = applyMessageDesign(new EmbedBuilder().setTitle(title.trim().slice(0, 256)).setDescription(((description || 'Choose the roles you would like to receive.') + '\n\nSelect all roles you want to keep each time you update your selection.').slice(0, 4000)), guild.id, 'roles');
    const menu = new StringSelectMenuBuilder().setCustomId(`roles:select:${id}`).setPlaceholder(design.selectPlaceholder || 'Choose your roles').setMinValues(0).setMaxValues(selected.length).addOptions(selected.map(role => ({ label: role.name.slice(0,100), value: role.id, description: `Select the ${role.name} role`.slice(0,100) })));
    const message = await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] });
    db.prepare('INSERT INTO role_panels(id,guild_id,channel_id,message_id,title,description,roles_json) VALUES(?,?,?,?,?,?,?)').run(id, guild.id, channel.id, message.id, title.trim().slice(0,256), String(description).slice(0,4000), JSON.stringify(roleIds));
    res.json({ success: true, id, messageId: message.id });
  } catch (error) {
    console.error('Role panel publish error:', error);
    res.status(500).json({ error: 'Could not publish the role selector. Check bot role hierarchy and channel permissions.' });
  }
});

app.post('/api/guilds/:guildId/community/verification-panels', requireLogin, requireManagedGuild, async (req, res) => {
  const { channelId, title, rulesText, verifiedRoleId, unverifiedRoleId = '' } = req.body || {};
  if (![channelId,title,rulesText,verifiedRoleId].every(value => typeof value === 'string' && value.trim()) || rulesText.length > 3900) return res.status(400).json({ error: 'Provide a channel, title, rules (up to 3900 characters), and verified role.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(channelId);
    const botMember = await guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return res.status(403).json({ error: 'The bot needs the Manage Roles permission to publish verification panels.' });
    const roles = await guild.roles.fetch();
    const verified = roles.get(verifiedRoleId);
    const unverified = unverifiedRoleId ? roles.get(unverifiedRoleId) : null;
    const valid = role => role && role.id !== guild.id && !role.managed && !role.permissions.has(PermissionsBitField.Flags.Administrator) && role.position < botMember.roles.highest.position;
    if (!channel?.isTextBased() || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages) || !valid(verified) || (unverifiedRoleId && !valid(unverified))) return res.status(400).json({ error: 'Invalid channel or role. The bot needs Send Messages and Manage Roles, with its highest role above both selected roles.' });
    const id = randomUUID();
    const design = getMessageDesign(guild.id, 'verification');
    const embed = applyMessageDesign(new EmbedBuilder().setTitle(title.trim().slice(0,256)).setDescription(rulesText.trim().slice(0,3900)), guild.id, 'verification');
    const button = new ButtonBuilder().setCustomId(`verify:accept:${id}`).setLabel((design.buttonLabel || 'I Agree').slice(0,80)).setStyle(ButtonStyle.Success);
    const message = await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(button)] });
    db.prepare('INSERT INTO verification_panels(id,guild_id,channel_id,message_id,title,rules_text,verified_role_id,unverified_role_id) VALUES(?,?,?,?,?,?,?,?)').run(id,guild.id,channel.id,message.id,title.trim().slice(0,256),rulesText.trim(),verifiedRoleId,unverifiedRoleId || null);
    res.json({ success: true, id, messageId: message.id });
  } catch (error) {
    console.error('Verification panel publish error:', error);
    res.status(500).json({ error: 'Could not publish the rules panel. Check bot role hierarchy and channel permissions.' });
  }
});


app.patch('/api/guilds/:guildId/community/role-panels/:panelId', requireLogin, requireManagedGuild, async (req, res) => {
  const panel = db.prepare('SELECT * FROM role_panels WHERE id=? AND guild_id=?').get(req.params.panelId, req.params.guildId);
  if (!panel) return res.status(404).json({ error: 'Role selector not found.' });
  const { channelId, title, description = '', roleIds } = req.body || {};
  if (typeof channelId !== 'string' || typeof title !== 'string' || !title.trim() || !Array.isArray(roleIds) || roleIds.length < 1 || roleIds.length > 25 || new Set(roleIds).size !== roleIds.length) return res.status(400).json({ error: 'Choose a channel, title and between 1 and 25 unique roles.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(channelId);
    const botMember = await guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return res.status(403).json({ error: 'The bot needs Manage Roles permission.' });
    if (!channel?.isTextBased() || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages)) return res.status(400).json({ error: 'The bot cannot send messages in that channel.' });
    const roles = await guild.roles.fetch();
    const selected = roleIds.map(id => roles.get(id));
    if (selected.some(role => !role || role.id === guild.id || role.managed || role.permissions.has(PermissionsBitField.Flags.Administrator) || role.position >= botMember.roles.highest.position)) return res.status(400).json({ error: 'One or more selected roles cannot safely be assigned by the bot.' });
    const id = panel.id;
    const design = getMessageDesign(guild.id, 'roles');
    const embed = applyMessageDesign(new EmbedBuilder().setTitle(title.trim().slice(0,256)).setDescription(((description || 'Choose the roles you would like to receive.') + '\n\nSelect all roles you want to keep each time you update your selection.').slice(0,4000)), guild.id, 'roles');
    const menu = new StringSelectMenuBuilder().setCustomId(`roles:select:${id}`).setPlaceholder(design.selectPlaceholder || 'Choose your roles').setMinValues(0).setMaxValues(selected.length).addOptions(selected.map(role => ({ label: role.name.slice(0,100), value: role.id, description: `Select the ${role.name} role`.slice(0,100) })));
    const message = await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(menu)] });
    const oldRoles = new Set(JSON.parse(panel.roles_json));
    const nextRoles = new Set(roleIds);
    const affected = db.prepare('SELECT user_id,role_id FROM role_panel_selections WHERE panel_id=?').all(id).filter(row => oldRoles.has(row.role_id) && !nextRoles.has(row.role_id));
    const deleteSelection = db.prepare('DELETE FROM role_panel_selections WHERE panel_id=? AND user_id=? AND role_id=?');
    for (const row of affected) {
      deleteSelection.run(id,row.user_id,row.role_id);
      const stillSelected = db.prepare('SELECT 1 FROM role_panel_selections WHERE user_id=? AND role_id=? LIMIT 1').get(row.user_id,row.role_id);
      if (stillSelected) continue;
      const ownership = db.prepare('SELECT bot_added FROM role_panel_assignments WHERE user_id=? AND role_id=?').get(row.user_id,row.role_id);
      if (ownership?.bot_added) {
        const member = await guild.members.fetch(row.user_id).catch(() => null);
        if (member?.roles.cache.has(row.role_id)) await member.roles.remove(row.role_id,'Role removed from an updated selector').catch(error => console.error('Role cleanup failed:',error));
      }
      db.prepare('DELETE FROM role_panel_assignments WHERE user_id=? AND role_id=?').run(row.user_id,row.role_id);
    }
    const oldChannel = await guild.channels.fetch(panel.channel_id).catch(() => null);
    if (oldChannel?.isTextBased() && panel.message_id) {
      const oldMessage = await oldChannel.messages.fetch(panel.message_id).catch(() => null);
      if (oldMessage) await oldMessage.delete().catch(() => {});
    }
    db.prepare('UPDATE role_panels SET channel_id=?,message_id=?,title=?,description=?,roles_json=? WHERE id=?').run(channel.id,message.id,title.trim().slice(0,256),String(description).slice(0,4000),JSON.stringify(roleIds),id);
    res.json({ success: true, id });
  } catch (error) {
    console.error('Role panel update error:',error);
    res.status(500).json({ error: 'Could not update the role selector.' });
  }
});

app.patch('/api/guilds/:guildId/community/verification-panels/:panelId', requireLogin, requireManagedGuild, async (req, res) => {
  const panel = db.prepare('SELECT * FROM verification_panels WHERE id=? AND guild_id=?').get(req.params.panelId,req.params.guildId);
  if (!panel) return res.status(404).json({ error: 'Verification panel not found.' });
  const { channelId,title,rulesText,verifiedRoleId,unverifiedRoleId='' } = req.body || {};
  if (![channelId,title,rulesText,verifiedRoleId].every(value => typeof value === 'string' && value.trim()) || rulesText.length > 3900) return res.status(400).json({ error: 'Provide a channel, title, rules (up to 3900 characters), and verified role.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(channelId);
    const botMember = await guild.members.fetchMe();
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageRoles)) return res.status(403).json({ error: 'The bot needs Manage Roles permission.' });
    const roles = await guild.roles.fetch();
    const verified = roles.get(verifiedRoleId);
    const unverified = unverifiedRoleId ? roles.get(unverifiedRoleId) : null;
    const valid = role => role && role.id !== guild.id && !role.managed && !role.permissions.has(PermissionsBitField.Flags.Administrator) && role.position < botMember.roles.highest.position;
    if (!channel?.isTextBased() || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages) || !valid(verified) || (unverifiedRoleId && !valid(unverified))) return res.status(400).json({ error: 'Invalid channel or role, or the bot lacks permission.' });
    const version = panel.version + 1;
    const design = getMessageDesign(guild.id, 'verification');
    const embed = applyMessageDesign(new EmbedBuilder().setTitle(title.trim().slice(0,256)).setDescription(rulesText.trim().slice(0,3900)), guild.id, 'verification');
    const button = new ButtonBuilder().setCustomId(`verify:accept:${panel.id}`).setLabel((design.buttonLabel || 'I Agree').slice(0,80)).setStyle(ButtonStyle.Success);
    const message = await channel.send({ embeds:[embed],components:[new ActionRowBuilder().addComponents(button)] });
    const oldChannel = await guild.channels.fetch(panel.channel_id).catch(() => null);
    if (oldChannel?.isTextBased() && panel.message_id) {
      const oldMessage = await oldChannel.messages.fetch(panel.message_id).catch(() => null);
      if (oldMessage) await oldMessage.delete().catch(() => {});
    }
    db.prepare('UPDATE verification_panels SET channel_id=?,message_id=?,title=?,rules_text=?,verified_role_id=?,unverified_role_id=?,version=? WHERE id=?').run(channel.id,message.id,title.trim().slice(0,256),rulesText.trim(),verifiedRoleId,unverifiedRoleId || null,version,panel.id);
    res.json({ success:true,id:panel.id,version });
  } catch (error) {
    console.error('Verification panel update error:',error);
    res.status(500).json({ error:'Could not update the rules panel.' });
  }
});


app.delete('/api/guilds/:guildId/community/role-panels/:panelId', requireLogin, requireManagedGuild, async (req, res) => {
  const panel = db.prepare('SELECT * FROM role_panels WHERE id=? AND guild_id=?').get(req.params.panelId,req.params.guildId);
  if (!panel) return res.status(404).json({ error:'Role selector not found.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const selections = db.prepare('SELECT user_id,role_id FROM role_panel_selections WHERE panel_id=?').all(panel.id);
    for (const selection of selections) {
      const other = db.prepare('SELECT 1 FROM role_panel_selections WHERE user_id=? AND role_id=? AND panel_id<>? LIMIT 1').get(selection.user_id,selection.role_id,panel.id);
      if (other) continue;
      const ownership = db.prepare('SELECT bot_added FROM role_panel_assignments WHERE user_id=? AND role_id=?').get(selection.user_id,selection.role_id);
      if (ownership?.bot_added) {
        const member = await guild.members.fetch(selection.user_id).catch(() => null);
        if (member?.roles.cache.has(selection.role_id)) await member.roles.remove(selection.role_id,'Role selector panel deleted').catch(error => console.error('Role cleanup failed:',error));
      }
      db.prepare('DELETE FROM role_panel_assignments WHERE user_id=? AND role_id=?').run(selection.user_id,selection.role_id);
    }
    const channel = await guild.channels.fetch(panel.channel_id).catch(() => null);
    if (channel?.isTextBased() && panel.message_id) {
      const message = await channel.messages.fetch(panel.message_id).catch(() => null);
      if (message) await message.delete().catch(() => {});
    }
    db.prepare('DELETE FROM role_panels WHERE id=?').run(panel.id);
    res.json({ success:true });
  } catch (error) {
    console.error('Role panel delete error:',error);
    res.status(500).json({ error:'Could not delete the role selector.' });
  }
});

app.delete('/api/guilds/:guildId/community/verification-panels/:panelId', requireLogin, requireManagedGuild, async (req, res) => {
  const panel = db.prepare('SELECT * FROM verification_panels WHERE id=? AND guild_id=?').get(req.params.panelId,req.params.guildId);
  if (!panel) return res.status(404).json({ error:'Verification panel not found.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(panel.channel_id).catch(() => null);
    if (channel?.isTextBased() && panel.message_id) {
      const message = await channel.messages.fetch(panel.message_id).catch(() => null);
      if (message) await message.delete().catch(() => {});
    }
    db.prepare('DELETE FROM verification_panels WHERE id=?').run(panel.id);
    res.json({ success:true });
  } catch (error) {
    console.error('Verification panel delete error:',error);
    res.status(500).json({ error:'Could not delete the rules panel.' });
  }
});


app.get('/api/guilds/:guildId/news', requireLogin, requireManagedGuild, (req, res) => {
  const webhook = db.prepare('SELECT guild_id,channel_id,webhook_id,name,created_at FROM news_webhooks WHERE guild_id=?').get(req.params.guildId) || null;
  const posts = db.prepare('SELECT id,channel_id,message_id,title,body,published_by,created_at FROM news_posts WHERE guild_id=? ORDER BY id DESC LIMIT 10').all(req.params.guildId);
  res.json({ webhook, posts });
});

app.post('/api/guilds/:guildId/news/webhook', requireLogin, requireManagedGuild, async (req, res) => {
  const { channelId, name = 'Platform News' } = req.body || {};
  if (typeof channelId !== 'string' || typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Choose a channel and provide a webhook name.' });
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channel = await guild.channels.fetch(channelId);
    const botMember = await guild.members.fetchMe();
    const permissions = channel?.permissionsFor(botMember);
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageWebhooks) || !permissions?.has(PermissionsBitField.Flags.ManageWebhooks)) {
      return res.status(403).json({ error: 'The bot needs Manage Webhooks permission in the selected channel.' });
    }
    if (![ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(channel.type) || typeof channel.createWebhook !== 'function') {
      return res.status(400).json({ error: 'Choose a regular text or announcement channel, not a thread or forum.' });
    }
    const created = await channel.createWebhook({ name: name.trim().slice(0,80), reason: 'Configured through the OrbitBot news publisher' });
    const encrypted = encryptWebhookToken(created.token, config.sessionSecret);
    const previous = db.prepare('SELECT * FROM news_webhooks WHERE guild_id=?').get(guild.id);
    db.prepare(`INSERT INTO news_webhooks(guild_id,channel_id,webhook_id,token_ciphertext,token_iv,token_tag,name)
      VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(guild_id) DO UPDATE SET channel_id=excluded.channel_id,webhook_id=excluded.webhook_id,
      token_ciphertext=excluded.token_ciphertext,token_iv=excluded.token_iv,token_tag=excluded.token_tag,
      name=excluded.name,created_at=CURRENT_TIMESTAMP`)
      .run(guild.id,channel.id,created.id,encrypted.ciphertext,encrypted.iv,encrypted.tag,created.name);
    if (previous?.webhook_id && previous?.token_ciphertext) {
      try {
        const oldToken = decryptWebhookToken(previous, config.sessionSecret);
        await new WebhookClient({ id: previous.webhook_id, token: oldToken }).delete('Replaced by a new platform news webhook');
      } catch (error) { console.warn('Could not remove the previous news webhook:', error.message); }
    }
    res.json({ success:true, webhook:{ channel_id:channel.id, webhook_id:created.id, name:created.name } });
  } catch (error) {
    console.error('News webhook setup error:', error);
    res.status(500).json({ error: 'Could not create the news webhook. Check Manage Webhooks permission and try again.' });
  }
});

app.delete('/api/guilds/:guildId/news/webhook', requireLogin, requireManagedGuild, async (req, res) => {
  const stored = db.prepare('SELECT * FROM news_webhooks WHERE guild_id=?').get(req.params.guildId);
  if (!stored) return res.json({ success:true });
  try {
    const token = decryptWebhookToken(stored, config.sessionSecret);
    await new WebhookClient({ id:stored.webhook_id, token }).delete('Disconnected from the platform news publisher').catch(error => {
      if (error.code !== 10015 && error.status !== 404) throw error;
    });
  } catch (error) {
    console.warn('News webhook deletion warning:', error.message);
  }
  db.prepare('DELETE FROM news_webhooks WHERE guild_id=?').run(req.params.guildId);
  res.json({ success:true });
});

app.post('/api/guilds/:guildId/news/publish', requireLogin, requireManagedGuild, async (req, res) => {
  const { title, body, link = '' } = req.body || {};
  if (typeof title !== 'string' || !title.trim() || title.length > 256 || typeof body !== 'string' || !body.trim() || body.length > 4000) {
    return res.status(400).json({ error:'Provide a title (up to 256 characters) and news text (up to 4000 characters).' });
  }
  if (typeof link !== 'string' || (link && (!/^https:\/\//i.test(link) || link.length > 500))) {
    return res.status(400).json({ error:'The optional link must be a valid HTTPS URL.' });
  }
  const stored = db.prepare('SELECT * FROM news_webhooks WHERE guild_id=?').get(req.params.guildId);
  if (!stored) return res.status(409).json({ error:'Create a news webhook for this server before publishing.' });
  try {
    const token = decryptWebhookToken(stored, config.sessionSecret);
    const webhook = new WebhookClient({ id:stored.webhook_id, token });
    const design = getMessageDesign(req.params.guildId, 'news');
    const embed = applyMessageDesign(new EmbedBuilder().setTitle(title.trim()).setDescription(body.trim()).setTimestamp(new Date()), req.params.guildId, 'news');
    if (link) embed.setURL(link);
    const message = await webhook.send({
      embeds:[embed],
      ...(design.webhookName ? { username: design.webhookName.slice(0,80) } : {}),
      ...(design.webhookAvatarUrl ? { avatarURL: design.webhookAvatarUrl } : {}),
      allowedMentions:{ parse:[] }
    });
    db.prepare('INSERT INTO news_posts(guild_id,channel_id,webhook_id,message_id,title,body,published_by) VALUES(?,?,?,?,?,?,?)')
      .run(req.params.guildId,stored.channel_id,stored.webhook_id,message.id || null,title.trim(),body.trim(),req.session.user.id);
    res.json({ success:true, messageId:message.id || null });
  } catch (error) {
    console.error('News publish error:',error);
    res.status(502).json({ error:'Discord could not publish this news post. The webhook may have been deleted; reconnect it in the dashboard.' });
  }
});


app.get('/api/guilds/:guildId/moderation', requireLogin, requireManagedGuild, async (req, res) => {
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const channels = await guild.channels.fetch();
    const botMember = await guild.members.fetchMe();
    const logChannels = channels.filter(channel => channel && channel.type === ChannelType.GuildText && channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages | PermissionsBitField.Flags.EmbedLinks)).map(channel => ({ id: channel.id, name: channel.name }));
    const settings = db.prepare('SELECT log_channel_id FROM moderation_settings WHERE guild_id=?').get(req.params.guildId) || { log_channel_id: '' };
    const cases = db.prepare('SELECT id,target_id,moderator_id,action,reason,duration_ms,created_at FROM moderation_cases WHERE guild_id=? ORDER BY id DESC LIMIT 30').all(req.params.guildId);
    const activity = db.prepare('SELECT id,actor_id,target_id,action,reason,source,metadata_json,created_at FROM moderation_activity WHERE guild_id=? ORDER BY id DESC LIMIT 100').all(req.params.guildId).map(row => ({ ...row, metadata: row.metadata_json ? JSON.parse(row.metadata_json) : null }));
    res.json({ logChannels, settings, cases, activity, canViewAuditLog: botMember.permissions.has(PermissionsBitField.Flags.ViewAuditLog) });
  } catch (error) {
    console.error('Moderation dashboard load error:', error);
    res.status(500).json({ error: 'Could not load moderation settings. Check the bot channel permissions.' });
  }
});

app.put('/api/guilds/:guildId/moderation/settings', requireLogin, requireManagedGuild, async (req, res) => {
  const logChannelId = typeof req.body?.logChannelId === 'string' ? req.body.logChannelId : '';
  try {
    if (logChannelId) {
      const guild = await client.guilds.fetch(req.params.guildId);
      const channel = await guild.channels.fetch(logChannelId);
      const botMember = await guild.members.fetchMe();
      if (channel?.type !== ChannelType.GuildText || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages)) {
        return res.status(400).json({ error: 'Choose a text channel where the bot can send messages.' });
      }
    }
    db.prepare(`INSERT INTO moderation_settings(guild_id,log_channel_id) VALUES(?,?)
      ON CONFLICT(guild_id) DO UPDATE SET log_channel_id=excluded.log_channel_id,updated_at=CURRENT_TIMESTAMP`)
      .run(req.params.guildId, logChannelId || null);
    recordModerationActivity({ guildId: req.params.guildId, actorId: req.session.user.id, action: 'moderation_log_settings_updated', reason: logChannelId ? 'Updated moderation activity log channel' : 'Disabled moderation log channel', source: 'dashboard', metadata: { logChannelId: logChannelId || null } });
    res.json({ success: true, logChannelId });
  } catch (error) {
    console.error('Moderation settings save error:', error);
    res.status(500).json({ error: 'Could not save the moderation log channel.' });
  }
});

app.get('/api/guilds/:guildId/tickets', requireLogin, requireManagedGuild, async (req, res) => {
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
    const botMember = await guild.members.fetchMe();
    const settings = db.prepare('SELECT * FROM ticket_settings WHERE guild_id=?').get(req.params.guildId) || null;
    const tickets = db.prepare('SELECT id,channel_id,user_id,status,claimed_by,closed_by,created_at,closed_at,category_id,priority FROM tickets WHERE guild_id=? ORDER BY created_at DESC LIMIT 100').all(req.params.guildId);
    const ticketUserIds = [...new Set(tickets.flatMap(ticket => [ticket.user_id, ticket.claimed_by].filter(Boolean)))];
    const ticketUsers = new Map(await Promise.all(ticketUserIds.map(async userId => {
      const member = await guild.members.fetch(userId).catch(() => null);
      return [userId, member?.displayName || member?.user?.username || null];
    })));
    for (const ticket of tickets) {
      ticket.owner_name = ticketUsers.get(ticket.user_id) || 'Unknown member';
      ticket.claimed_by_name = ticket.claimed_by ? (ticketUsers.get(ticket.claimed_by) || 'Unknown member') : null;
    }
    const ticketCategories = db.prepare('SELECT id,name,description,emoji,color,channel_category_id,support_roles_json,transcript_channel_id,default_priority FROM ticket_categories WHERE guild_id=? ORDER BY created_at').all(req.params.guildId).map(row => ({...row,support_roles:JSON.parse(row.support_roles_json)}));
    const sendable = channels.filter(channel => channel && channel.type === ChannelType.GuildText && channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.ViewChannel)).map(channel => ({ id: channel.id, name: channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages | PermissionsBitField.Flags.EmbedLinks) ? channel.name : `${channel.name} (grant bot Send Messages + Embed Links)` }));
    const transcriptChannels = channels.filter(channel => channel && channel.type === ChannelType.GuildText && channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages | PermissionsBitField.Flags.EmbedLinks | PermissionsBitField.Flags.AttachFiles)).map(channel => ({ id: channel.id, name: channel.name }));
    const categories = channels.filter(channel => channel && channel.type === ChannelType.GuildCategory).map(channel => ({ id: channel.id, name: channel.name }));
    const supportRoles = roles.filter(role => role.id !== guild.id && !role.managed).map(role => ({ id: role.id, name: role.name }));
    res.json({
      settings: settings ? { ...settings, support_roles: JSON.parse(settings.support_roles_json) } : null,
      tickets, ticketCategories, channels: sendable, transcriptChannels, categories, supportRoles,
      canManageChannels: botMember.permissions.has(PermissionsBitField.Flags.ManageChannels)
    });
  } catch (error) {
    console.error('Ticket dashboard load error:', error);
    res.status(500).json({ error: 'Could not load ticket settings. Check the bot permissions.' });
  }
});

app.post('/api/guilds/:guildId/tickets/panel', requireLogin, requireManagedGuild, async (req, res) => {
  const { channelId, categoryId = '', transcriptChannelId = '', supportRoleIds = [], title, description } = req.body || {};
  if (typeof channelId !== 'string' || typeof title !== 'string' || !title.trim() || title.length > 256 ||
      typeof description !== 'string' || !description.trim() || description.length > 3500 || !Array.isArray(supportRoleIds) ||
      supportRoleIds.length > 20 || supportRoleIds.some(id => typeof id !== 'string') || new Set(supportRoleIds).size !== supportRoleIds.length) {
    return res.status(400).json({ error: 'Choose a panel channel, title, description and up to 20 unique support roles.' });
  }
  try {
    const guild = await client.guilds.fetch(req.params.guildId);
    const [channel, botMember, roles] = await Promise.all([guild.channels.fetch(channelId), guild.members.fetchMe(), guild.roles.fetch()]);
    if (!botMember.permissions.has(PermissionsBitField.Flags.ManageChannels)) return res.status(403).json({ error: 'The bot needs Manage Channels permission to create private ticket channels.' });
    if (channel?.type !== ChannelType.GuildText || !channel.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages | PermissionsBitField.Flags.EmbedLinks)) return res.status(400).json({ error: 'Choose a text channel where the bot can send messages and embeds.' });
    if (categoryId) {
      const category = await guild.channels.fetch(categoryId);
      if (category?.type !== ChannelType.GuildCategory) return res.status(400).json({ error: 'Choose a valid category for ticket channels.' });
    }
    if (transcriptChannelId) {
      const transcript = await guild.channels.fetch(transcriptChannelId);
      if (transcript?.type !== ChannelType.GuildText || !transcript.permissionsFor(botMember)?.has(PermissionsBitField.Flags.SendMessages | PermissionsBitField.Flags.EmbedLinks | PermissionsBitField.Flags.AttachFiles)) return res.status(400).json({ error: 'Choose a valid transcript text channel where the bot can send messages.' });
    }
    if (supportRoleIds.some(id => !roles.has(id) || id === guild.id || roles.get(id).managed)) return res.status(400).json({ error: 'One or more support roles are invalid.' });
    const previous = db.prepare('SELECT * FROM ticket_settings WHERE guild_id=?').get(guild.id);
    const embed = new EmbedBuilder().setColor(0x3986E8).setTitle(title.trim()).setDescription(description.trim()).setFooter({ text: 'Private support · One open ticket per member' });
    const categoryRows = [];
    const ticketCategories = db.prepare('SELECT id,name,emoji FROM ticket_categories WHERE guild_id=? ORDER BY created_at LIMIT 25').all(guild.id);
    if (ticketCategories.length) { for (let i=0;i<ticketCategories.length;i+=5) categoryRows.push(new ActionRowBuilder().addComponents(...ticketCategories.slice(i,i+5).map(c=>new ButtonBuilder().setCustomId(`ticket:create:${c.id}`).setLabel(c.name.slice(0,70)).setEmoji(c.emoji || '🎫').setStyle(ButtonStyle.Primary)))); }
    else categoryRows.push(new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId('ticket:create').setLabel('Open a ticket').setStyle(ButtonStyle.Primary)));
    let message = null;
    if (previous?.panel_channel_id === channel.id && previous.panel_message_id) {
      const oldChannel = await guild.channels.fetch(previous.panel_channel_id).catch(() => null);
      const oldMessage = oldChannel?.isTextBased() ? await oldChannel.messages.fetch(previous.panel_message_id).catch(() => null) : null;
      if (oldMessage) message = await oldMessage.edit({ embeds: [embed], components: categoryRows });
    }
    if (!message) {
      if (previous?.panel_channel_id && previous?.panel_message_id) {
        const oldChannel = await guild.channels.fetch(previous.panel_channel_id).catch(() => null);
        const oldMessage = oldChannel?.isTextBased() ? await oldChannel.messages.fetch(previous.panel_message_id).catch(() => null) : null;
        if (oldMessage) await oldMessage.delete().catch(() => {});
      }
      message = await channel.send({ embeds: [embed], components: categoryRows });
    }
    db.prepare(`INSERT INTO ticket_settings(guild_id,panel_channel_id,panel_message_id,category_id,support_roles_json,transcript_channel_id,title,description)
      VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(guild_id) DO UPDATE SET panel_channel_id=excluded.panel_channel_id,panel_message_id=excluded.panel_message_id,
      category_id=excluded.category_id,support_roles_json=excluded.support_roles_json,transcript_channel_id=excluded.transcript_channel_id,
      title=excluded.title,description=excluded.description,updated_at=CURRENT_TIMESTAMP`)
      .run(guild.id, channel.id, message.id, categoryId || null, JSON.stringify(supportRoleIds), transcriptChannelId || null, title.trim(), description.trim());
    recordModerationActivity({ guildId: guild.id, actorId: req.session.user.id, action: 'ticket_panel_updated', reason: 'Created or updated the support ticket panel', source: 'dashboard', metadata: { channelId: channel.id, categoryId: categoryId || null, supportRoleIds, transcriptChannelId: transcriptChannelId || null } });
    res.json({ success: true, panelMessageId: message.id });
  } catch (error) {
    console.error('Ticket panel publish error:', error);
    res.status(500).json({ error: 'Could not publish the ticket panel. Check Manage Channels and channel permissions.' });
  }
});


app.post('/api/guilds/:guildId/tickets/categories', requireLogin, requireManagedGuild, async (req,res) => {
 const {name,description='',emoji='🎫',color='#3986E8',channelCategoryId='',supportRoleIds=[],transcriptChannelId='',defaultPriority='normal'}=req.body||{};
 if(typeof name!=='string'||!name.trim()||name.length>80||typeof description!=='string'||description.length>1000||typeof emoji!=='string'||emoji.length>16||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||!Array.isArray(supportRoleIds)||supportRoleIds.length>20||supportRoleIds.some(x=>typeof x!=='string')||new Set(supportRoleIds).size!==supportRoleIds.length||!['low','normal','high','urgent'].includes(defaultPriority)) return res.status(400).json({error:'Invalid category settings.'});
 try {
  const guild=await client.guilds.fetch(req.params.guildId), roles=await guild.roles.fetch();
  if(supportRoleIds.some(id=>!roles.has(id)||id===guild.id||roles.get(id).managed)) return res.status(400).json({error:'One or more support roles are invalid.'});
  if(channelCategoryId&&(await guild.channels.fetch(channelCategoryId))?.type!==ChannelType.GuildCategory) return res.status(400).json({error:'Choose a valid Discord channel category.'});
  if(transcriptChannelId){const ch=await guild.channels.fetch(transcriptChannelId),bot=await guild.members.fetchMe();if(ch?.type!==ChannelType.GuildText||!ch.permissionsFor(bot)?.has(PermissionsBitField.Flags.SendMessages|PermissionsBitField.Flags.AttachFiles))return res.status(400).json({error:'Invalid transcript channel or missing bot permissions.'});}
  const id=randomUUID(); db.prepare('INSERT INTO ticket_categories(id,guild_id,name,description,emoji,color,channel_category_id,support_roles_json,transcript_channel_id,default_priority) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,guild.id,name.trim(),description.trim(),emoji,color,channelCategoryId||null,JSON.stringify(supportRoleIds),transcriptChannelId||null,defaultPriority);
  recordModerationActivity({guildId:guild.id,actorId:req.session.user.id,action:'ticket_category_created',reason:`Created ticket category: ${name.trim()}`,source:'dashboard',metadata:{categoryId:id}});
  res.json({success:true,id});
 }catch(error){console.error('Ticket category create error:',error);res.status(500).json({error:'Could not create ticket category.'});}
});
app.patch('/api/guilds/:guildId/tickets/categories/:categoryId', requireLogin, requireManagedGuild, async (req,res) => {
 const {name,description='',emoji='🎫',color='#3986E8',channelCategoryId='',supportRoleIds=[],transcriptChannelId='',defaultPriority='normal'}=req.body||{};
 if(typeof name!=='string'||!name.trim()||name.length>80||typeof description!=='string'||description.length>1000||typeof emoji!=='string'||emoji.length>16||typeof color!=='string'||!/^#[0-9a-f]{6}$/i.test(color)||!Array.isArray(supportRoleIds)||supportRoleIds.length>20||supportRoleIds.some(x=>typeof x!=='string')||new Set(supportRoleIds).size!==supportRoleIds.length||!['low','normal','high','urgent'].includes(defaultPriority))return res.status(400).json({error:'Invalid category settings.'});
 try{const guild=await client.guilds.fetch(req.params.guildId),roles=await guild.roles.fetch();if(supportRoleIds.some(id=>!roles.has(id)||id===guild.id||roles.get(id).managed))return res.status(400).json({error:'One or more support roles are invalid.'});if(channelCategoryId&&(await guild.channels.fetch(channelCategoryId))?.type!==ChannelType.GuildCategory)return res.status(400).json({error:'Invalid Discord channel category.'});const r=db.prepare('UPDATE ticket_categories SET name=?,description=?,emoji=?,color=?,channel_category_id=?,support_roles_json=?,transcript_channel_id=?,default_priority=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND guild_id=?').run(name.trim(),description.trim(),emoji,color,channelCategoryId||null,JSON.stringify(supportRoleIds),transcriptChannelId||null,defaultPriority,req.params.categoryId,guild.id);if(!r.changes)return res.status(404).json({error:'Category not found.'});recordModerationActivity({guildId:guild.id,actorId:req.session.user.id,action:'ticket_category_updated',reason:`Updated ticket category: ${name.trim()}`,source:'dashboard',metadata:{categoryId:req.params.categoryId}});res.json({success:true});}catch(error){console.error(error);res.status(500).json({error:'Could not update category.'});}
});
app.delete('/api/guilds/:guildId/tickets/categories/:categoryId', requireLogin, requireManagedGuild, (req,res)=>{const row=db.prepare('SELECT name FROM ticket_categories WHERE id=? AND guild_id=?').get(req.params.categoryId,req.params.guildId);if(!row)return res.status(404).json({error:'Category not found.'});db.prepare('DELETE FROM ticket_categories WHERE id=? AND guild_id=?').run(req.params.categoryId,req.params.guildId);recordModerationActivity({guildId:req.params.guildId,actorId:req.session.user.id,action:'ticket_category_deleted',reason:`Deleted ticket category: ${row.name}`,source:'dashboard',metadata:{categoryId:req.params.categoryId}});res.json({success:true});});

app.get('/dashboard', requireLogin, (_req, res) => {
  res.sendFile(path.resolve(dirname, '../../public/dashboard.html'));
});
app.get('/dashboard/:page', requireLogin, (req, res) => {
  const pages = new Set(['modules', 'community', 'news', 'design', 'surveys', 'moderation', 'tickets']);
  if (!pages.has(req.params.page)) return res.redirect('/dashboard');
  res.sendFile(path.resolve(dirname, '../../public/dashboard.html'));
});
