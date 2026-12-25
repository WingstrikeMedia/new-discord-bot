# New Discord Bot

A modular self-hosted Discord bot with a web dashboard and local SQLite storage. The project name and branding are temporary.

## Requirements
- Node.js 22 or newer
- Discord application credentials
- Linux VPS recommended for 24/7 production hosting

SQLite is created automatically in `data/application.sqlite`; no separate database installation is required.

## Quick start
1. Copy `.env.example` to `.env` and configure Discord credentials and a long random session secret.
2. Run `npm install`.
3. In the Discord Developer Portal, add the exact `DISCORD_REDIRECT_URI` as an OAuth2 redirect URL.
4. Invite the bot with `bot` and `applications.commands` scopes and suitable permissions.
5. Run `npm run commands:deploy`, then `npm start`.
6. Open `http://localhost:3000`.

## Features in the foundation
- Discord.js client and slash-command deployment
- Discord OAuth2 dashboard authentication
- SQLite persistence and per-server module settings
- Interactive quick polls
- Multi-question survey database model
- Health endpoint

See `docs/ARCHITECTURE.md` and `docs/DEPLOYMENT.md`. Never commit `.env`; back up the `data/` directory.
