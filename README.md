# Community Bot Platform

A centrally hosted Discord bot with a public website and per-server web dashboard. One bot service can serve many independent Discord communities. Server owners only invite the bot and configure it online; they do not install software or databases.

## Stack

- Node.js 22+ and discord.js
- Express public website and Discord OAuth2 dashboard
- SQLite application and session databases, created automatically
- Per-server configuration isolated by Discord server ID

## Local development

1. Create a Discord application and bot in the Discord Developer Portal.
2. Add `http://localhost:3000/auth/discord/callback` as an OAuth2 redirect URL.
3. Copy `.env.example` to `.env` and fill in the Discord token, client ID, client secret and a long random session secret.
4. Run `npm install`.
5. Run `npm run commands:deploy`.
6. Run `npm start` and open `http://localhost:3000`.

SQLite files are created automatically in `data/`. No database server or manual schema setup is needed.

## Public service flow

1. A community owner visits the public website and clicks **Add to Discord**.
2. Discord lets them choose a server and authorize the bot.
3. They log in to the dashboard with Discord.
4. The dashboard lists only servers where the bot is installed and the logged-in user has Manage Server or Administrator permission.
5. They configure their server. The bot runs centrally on the VPS and applies settings for that server.

## Current features

- Hosted bot process and public landing page with bot invitation.
- Discord OAuth2 login with server permission checks.
- Multi-server dashboard with server-specific module settings.
- Interactive polls and multi-question text surveys via Discord slash commands.
- Moderation commands for warnings, timeouts, kicks, bans and warning history, with configurable case logging.
- Private support tickets with configurable panels, staff roles, claiming, closing, reopening and optional transcripts.
- SQLite persistence and health endpoint.

Planned, not implemented: welcome/goodbye, auto roles, server event logging, utility commands and fun commands. The dashboard labels these as coming soon.

## Production

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for Linux VPS, systemd, Nginx and HTTPS setup.

Set `NODE_ENV=production`, `PUBLIC_BASE_URL` and `DISCORD_REDIRECT_URI` to your public HTTPS domain. Keep Node bound to localhost behind a reverse proxy. Persist and back up `data/`.

This is the initial public multi-server platform foundation, not a claim of full MEE6 feature parity.
