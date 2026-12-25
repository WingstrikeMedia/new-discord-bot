# Architecture

The bot and dashboard run in one Node.js service and share services and SQLite.

- `src/bot/`: Discord client, commands and interactions
- `src/dashboard/`: Express routes and Discord OAuth2
- `src/modules/`: module registry
- `src/database/`: SQLite schema
- `src/services/`: shared business logic
- `public/`: dashboard HTML, CSS and JavaScript
- `scripts/`: operational scripts

Modules are enabled per server. Planned modules include moderation, welcome/goodbye, auto roles, tickets, logging, utilities, fun, polls and surveys.

## Surveys and polls
Quick polls are single-question votes. Surveys support multiple questions, question types, answer choices, anonymous/public response settings, scheduling and result publication. The schema separates surveys, questions, options, responses and answers. The survey builder and response workflow are a dedicated next milestone.
