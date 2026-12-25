# Testing checklist

## Automated checks
Run these after installing dependencies:

```bash
npm run check
npm test
```

GitHub Actions runs the same checks for pushes and pull requests to `main`.

## Discord integration test
1. Create a dedicated test server.
2. Create a Discord application and bot user in the Developer Portal.
3. Add the local callback URL to the OAuth2 redirect allowlist.
4. Configure the four required values in `.env`.
5. Invite the bot to the test server with the `bot` and `applications.commands` scopes.
6. Run `npm run commands:deploy`, then `npm start`.
7. Open the dashboard and sign in with a server administrator account.
8. Select the test server and enable Surveys. Polls are enabled by default.
9. Run `/poll create`, vote using multiple accounts, change a vote, then close it with the poll ID shown in its footer.
10. Run `/survey create`, submit a response, try to submit a second time with the same account, inspect results, and close the survey.
11. Restart the process and confirm the poll/survey data remains in the local SQLite database.

## Expected first-release limitations
- Survey questions are text responses, up to five per survey.
- A Discord user can submit one response per survey.
- Anonymous survey results hide respondent identities, while a stable respondent identifier is retained internally to enforce one response per user.
- Polls support up to four options and one current vote per user.
- Poll and survey scheduling, CSV export, dashboard survey creation, and richer question types are not in this testing milestone.
- The other dashboard modules are visible as planned, but are not implemented yet.

Do not use a production community as the first test environment. Use a private test server and test bot.
