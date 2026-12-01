# Hermes RFP Agent Starter

A starter scaffold for a cloud-scheduled Hermes Agent RFP research workflow. This is not a deployed or production-ready system. Configure and test all services before enabling automation.

## Architecture
- Hermes Agent runs as a bounded job in GitHub Actions.
- Cloudflare Worker receives Discord HTTP interactions and manages commands/tasks.
- Cloudflare D1 stores agent state and queued tasks.
- Discord slash commands are the operator interface.

## Important limitations
- Scheduled GitHub Actions are periodic, not a persistent 24/7 process.
- The Discord application may not appear online because this uses HTTP interactions, not a persistent Gateway connection.
- Gmail integration, importing private spreadsheets, advanced web search integrations, and production hardening are not included yet.
- Never commit API keys, tokens, private lead data, or Gmail exports.

## Setup overview
1. Create a GitHub repository and upload this project.
2. Create a Cloudflare D1 database and apply `worker/schema.sql`.
3. Set the D1 database ID in `worker/wrangler.jsonc`.
4. Deploy the Worker from the `worker` directory.
5. Create a Discord application and configure its Interactions Endpoint URL as `https://YOUR-WORKER/discord/interactions`.
6. Configure Worker secrets and GitHub Actions secrets as documented in `worker/README.md` and `.github/workflows/hermes-cycle.yml`.
7. Configure a Hermes-compatible model provider and test manually before enabling scheduled runs.

Do not turn on autonomous research until the workflow has passed a manual test.
