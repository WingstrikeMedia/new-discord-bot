# Linux VPS deployment

The first release is intended to be tested locally before VPS deployment.

1. Install Node.js 22+ and create an unprivileged service account.
2. Clone the repository and run `npm install`.
3. Create production `.env` credentials and set the public HTTPS callback/origin.
4. Put Nginx in front of the app, proxying to its localhost port, and enable HTTPS.
5. Run `npm run commands:deploy` after slash command changes.
6. Run with systemd using automatic restart and enable at boot.
7. Back up `data/` regularly to storage outside the VPS.

The default bind address is 127.0.0.1. Do not expose the Node port, SQLite database or `.env` publicly. Use a long random `SESSION_SECRET` and never commit Discord credentials.
