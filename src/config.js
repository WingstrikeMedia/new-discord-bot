import 'dotenv/config';

const required = ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'SESSION_SECRET'];

export function validateConfig() {
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}. Copy .env.example to .env.`);
  }
  if (process.env.NODE_ENV === 'production' && !process.env.PUBLIC_BASE_URL) {
    throw new Error('PUBLIC_BASE_URL is required in production (for example https://bot.example.com).');
  }
}

const publicBaseUrl = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

export const config = {
  token: process.env.DISCORD_TOKEN,
  clientId: process.env.DISCORD_CLIENT_ID,
  clientSecret: process.env.DISCORD_CLIENT_SECRET,
  publicBaseUrl,
  redirectUri: process.env.DISCORD_REDIRECT_URI || `${publicBaseUrl}/auth/discord/callback`,
  sessionSecret: process.env.SESSION_SECRET,
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '127.0.0.1',
  nodeEnv: process.env.NODE_ENV || 'development',
  botPermissions: process.env.BOT_PERMISSIONS || '1100317019158'
};
