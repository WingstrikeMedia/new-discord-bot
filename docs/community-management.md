# Community management setup

## Required Discord configuration

The Role Selector and Rules & Verification features assign roles on behalf of members.

1. In **Discord Developer Portal → Applications → your application → Bot**, enable **Server Members Intent**.
2. In each server, grant the bot **Manage Roles**. Do not grant Administrator.
3. In **Server Settings → Roles**, move the bot's highest role above every role it should assign or remove.
4. Give the bot **View Channel**, **Send Messages**, and **Embed Links** in the channels where it should publish panels.
5. The dashboard only lists assignable roles below the bot's highest role. Managed roles, @everyone, and Administrator roles are excluded.

The default invite permission integer includes Manage Roles. Existing installations do not gain permissions automatically: grant Manage Roles to the existing bot role in the server settings, or reinstall using the updated invite link.

## Role Selector

Server administrators select a channel, panel title, description, and up to 25 allowed roles in the dashboard. The bot publishes a Discord multi-select dropdown. Members can select or clear roles at any time.

The bot records which roles it added through the selector and avoids removing roles that members already had or that are still selected in another panel.

## Rules & Verification

Server administrators configure the rules text, channel, verified role, and optional unverified role to remove. The published **I Agree** button assigns the verified role and removes the configured unverified role.

To restrict channels until verification, configure Discord channel permissions yourself: deny **View Channel** to `@everyone`, then allow **View Channel** for the verified role. The bot intentionally does not rewrite channel permission overwrites.

## Server isolation

Panel records and member selections are scoped to their Discord server and panel. Only users with Manage Server or Administrator permission for a server can manage that server's dashboard settings.

## News Publisher

The dashboard can create one platform-managed Discord webhook per server. Choose a regular text or announcement channel and create or replace the webhook. Webhook tokens are encrypted with AES-256-GCM using a key derived from the server's `SESSION_SECRET`; the raw token is never returned to the browser. The dashboard can then publish titled news embeds, optionally linking to an HTTPS page. Mentions are disabled on platform news posts.

The bot needs **Manage Webhooks** in the selected channel to create or replace the webhook. The default invite permission integer includes Manage Webhooks as well as Manage Roles. Existing bot installations must be granted Manage Webhooks in the server's role/channel permissions; changing the invite default does not update permissions already granted. Keep `SESSION_SECRET` private and at least 32 characters long. If it is changed, previously stored webhook tokens can no longer be decrypted and the webhook must be reconnected.
