# Moderation and tickets

Both modules are enabled per Discord server from **Dashboard → Feature modules**. Settings and case/ticket records are isolated by guild ID.

## Moderation

The dashboard's **Moderation** page lets server managers choose an optional text channel for case logs and review recent cases.

Slash commands:
- `/mod warn user reason` — records a warning.
- `/mod timeout user duration reason` — timeout using `10m`, `2h`, `7d`, etc.; maximum 28 days.
- `/mod kick user reason`
- `/mod ban user reason`
- `/mod warnings user`
- `/mod clear-warnings user` — requires Manage Server.

The bot checks the invoking member's Discord permission, member role hierarchy and (for timeout/kick/ban) its own permissions and role hierarchy. Warning history and moderation cases are stored in SQLite. A configured log channel receives an embed for each recorded warning, timeout, kick or ban.

## Tickets

The dashboard's **Tickets** page configures one ticket panel per server:
- Panel channel and optional ticket category.
- Support roles that can view and respond to tickets.
- Optional transcript channel.
- Panel title and description.

Members click **Open a ticket** to create a private text channel. Each member can have one open ticket at a time. The ticket owner and configured support team can view it; support staff can claim, close, reopen and delete closed tickets. The owner can close their own ticket. Closing optionally sends a transcript containing the latest 100 messages to the configured transcript channel.

The bot requires **Manage Channels**, **View Channel**, **Send Messages**, **Embed Links**, **Read Message History** and **Attach Files**. For moderation actions it also needs **Moderate Members**, **Kick Members** and **Ban Members**. It also needs permission to view/send in the panel and transcript channels. Support roles should be configured in the dashboard and have access to the ticket category only as intended.

## Deployment

After updating the VPS:
1. Set `BOT_PERMISSIONS=1100317052054` in the production `.env`, or grant the bot role **Manage Channels**, **View Audit Log**, **Attach Files**, **Moderate Members**, **Kick Members** and **Ban Members** directly in Discord.
2. Reauthorize the bot if using the updated invite URL, so Discord grants the added permissions.
3. Run `npm run commands:deploy` to register the new `/mod` command.
4. Restart the `discord-platform` systemd service.
5. Enable Moderation and Tickets under **Feature modules** for each server before using them.

The bot's highest role must be above members it times out, kicks or bans. Moderators also need the relevant Discord permission for each action.

## Complete moderator activity history

The **Moderator activity** feed on the dashboard stores:
- Every successful `/mod` action, including warnings, timeouts, kicks, bans, warning-history views and warning clears.
- Discord audit-log actions performed directly by human moderators, including member moderation, message/channel/role changes and other actions Discord exposes in its guild audit log.
- Ticket lifecycle and support-team actions, including claim, close, reopen and delete.
- Moderation and ticket configuration changes made through the web dashboard.

Activity records include the actor, target when available, action, reason, source and timestamp. Records are isolated by server and retained in the platform database. Discord audit-log records are deduplicated by Discord's audit-log entry ID.

For Discord-side activity collection, the bot needs the **View Audit Log** permission and the `GuildModeration` gateway intent (enabled in the bot code; it is not a privileged Developer Portal toggle). Set `BOT_PERMISSIONS=1100317052054` in the production `.env`, or grant **View Audit Log** directly to the bot role. Restart the bot after updating permissions. Discord only exposes actions that appear in its guild audit log; actions Discord does not audit cannot be attributed reliably.


## Custom ticket categories

The **Tickets** dashboard page supports multiple category buttons on the published ticket panel. Each category is configured independently per server with:
- Name, emoji, description and embed accent color.
- Discord channel category used for private ticket channels.
- Category-specific support roles.
- Optional category-specific transcript destination.
- Default priority: Low, Normal, High or Urgent.

Create or edit categories in the dashboard, then click **Publish / update ticket panel** to refresh the Discord panel. Members choose a category when opening a ticket. The category and priority are stored on the ticket, and category-specific routing, staff access and transcript destination are applied when available. Existing tickets and the previous single-button configuration remain supported.
