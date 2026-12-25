# Public Linux VPS deployment

This is a hosted multi-server service. Server owners do not install or run the bot; one central Node.js process connects to Discord and serves the public website.

## 1. Prepare the Discord application

1. Create one application and bot user in the Discord Developer Portal.
2. Enable the bot and copy its token.
3. In OAuth2, add the exact callback URL: `https://YOUR_DOMAIN/auth/discord/callback`.
4. Keep the application public and use the website's `/invite` route to generate the bot authorization link.
5. The bot needs the Guilds gateway intent. The default invite permissions are View Channel, Send Messages, Embed Links and Read Message History.

## 2. Install on the VPS

Use a supported Node.js 22+ Linux installation. Clone the repository, then run:

```bash
npm install
cp .env.example .env
```

Set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, a long random `SESSION_SECRET`, and the public URLs:

```env
NODE_ENV=production
PUBLIC_BASE_URL=https://YOUR_DOMAIN
DISCORD_REDIRECT_URI=https://YOUR_DOMAIN/auth/discord/callback
HOST=127.0.0.1
PORT=3000
```

The SQLite application database and session database are created automatically in the `data/` directory. No separate database server or manual schema setup is required. Keep this directory persistent and back it up.

Deploy slash commands once:

```bash
npm run commands:deploy
```

## 3. Run as a systemd service

Create a dedicated unprivileged Linux user and a systemd unit. Example (adjust the path and user):

```ini
[Unit]
Description=Community Discord Bot
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=communitybot
WorkingDirectory=/opt/community-bot
ExecStart=/usr/bin/node /opt/community-bot/src/index.js
Restart=always
RestartSec=5
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

Protect the `.env` file so only the service user can read it. Enable the unit with systemd and inspect logs with journalctl.

## 4. Reverse proxy and HTTPS

Configure Nginx to proxy the public domain to `http://127.0.0.1:3000`, preserve the Host and X-Forwarded-Proto headers, and enable HTTPS with a trusted certificate. The Express app trusts one proxy hop in production so secure session cookies work behind Nginx.

## 5. How server owners use it

1. Open the public website and choose **Add to Discord**.
2. Authorize the bot for a server they manage.
3. Choose **Dashboard login** and authorize Discord identity plus server list access.
4. The dashboard only lists servers where the bot is installed and the signed-in user has Manage Server or Administrator permission.
5. Settings are stored centrally and keyed by Discord server ID.

The website and bot are one hosted service. Do not ask community owners to clone the repository, install Node.js, or configure SQLite.

## Operational notes

- Use a single application instance with SQLite. If scaling to multiple Node processes or hosts later, migrate to a shared database such as PostgreSQL and a shared session store.
- Do not expose port 3000 directly to the internet.
- Never commit secrets or SQLite data.
- The current dashboard controls per-server module enablement. It is an initial hosted platform, not feature parity with MEE6; modules marked planned are not implemented.
