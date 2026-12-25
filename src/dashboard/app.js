import express from 'express';
import session from 'express-session';
import connectSqlite3 from 'connect-sqlite3';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { db } from '../database/index.js';
import { modules } from '../modules/registry.js';
import { getGuildModules, setModuleEnabled, ensureGuild } from '../services/guild-settings.js';
import { client } from '../bot/client.js';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const SQLiteStore = connectSqlite3(session);
const dataDir = path.resolve(dirname, '../../data');
export const app = express();

app.set('trust proxy', config.nodeEnv === 'production' ? 1 : false);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.use(session({
  store: new SQLiteStore({ db: 'sessions.sqlite', dir: dataDir, table: 'sessions' }),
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
  guilds: manageableGuilds(req).map(({ id, name, icon }) => ({ id, name, icon }))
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

app.get('/dashboard', requireLogin, (_req, res) => {
  res.sendFile(path.resolve(dirname, '../../public/dashboard.html'));
});
