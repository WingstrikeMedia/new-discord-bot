# New Discord Bot

A modular, self-hosted Discord bot with a web dashboard and local SQLite database. The project name and branding are temporary.

## Requirements
- Node.js 22 or newer
- Discord application credentials
- Linux VPS recommended for always-on production hosting

SQLite is created automatically in `data/application.sqlite`. No database server or manual database setup is required.

## Local testing setup
1. Create a Discord application at https://discord.com/developers/applications.
2. Add a bot user and copy its token.
3. Under OAuth2, add the callback URL from `.env.example` (for local testing: `http://localhost:3000/auth/discord/callback`).
4. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and a long random `SESSION_SECRET`.
5. Invite the bot to a test server using the `bot` and `applications.commands` scopes. Grant Send Messages, Embed Links and Use Application Commands.
6. Run `npm install`.
7. Run `npm run commands:deploy` to register slash commands.
8. Run `npm start` and open `http://localhost:3000`.

For development with automatic restarts use `npm run dev`. Run automated checks with `npm run check` and `npm test`.

## Available commands

### Polls
- `/poll create` — create a poll with two to four options. Members can change their vote; results update after each vote.

### Surveys
- `/survey create` — create a survey with up to five text questions and choose anonymous response display.
- `/survey close id:<survey-id>` — close a survey (creator or server manager).
- `/survey results id:<survey-id>` — view collected answers.

Survey responses are limited to one per Discord account per survey. Anonymous surveys do not display respondent identities in results; the application retains a respondent identifier to prevent duplicate submissions. Survey answers are text-based in this first test release.

## Dashboard
Sign in using Discord. The dashboard lists servers where your account has Manage Server or Administrator permissions. Choose a server and enable or disable available modules. Polls are enabled by default; surveys can be enabled from the dashboard.

## Current implementation status
Implemented: Discord bot connection, slash-command registration, interactive quick polls, multi-question text surveys and responses, SQLite persistence, Discord OAuth2 dashboard, per-server module toggles, health endpoint and automated CI checks.

Planned, not yet implemented: moderation, welcome/goodbye, auto roles, tickets, server event logging, utility commands and fun commands. These appear as planned modules in the dashboard and cannot be enabled yet.

## Security and production
- Never commit `.env` or share your bot token/client secret.
- Use HTTPS for the public dashboard and set `DASHBOARD_ORIGIN` and `DISCORD_REDIRECT_URI` to the production domain.
- Keep the Node service bound to localhost behind Nginx.
- Use a long random `SESSION_SECRET`.
- Run as an unprivileged Linux user with systemd restart-on-failure.
- Back up `data/` regularly and store backups away from the VPS.

See `docs/DEPLOYMENT.md` for the VPS deployment outline.
