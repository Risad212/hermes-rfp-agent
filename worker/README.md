# Cloudflare Worker setup

This is an initial scaffold, not a complete bot backend. The `/health` endpoint and Discord signature verification/PING plus `/on`, `/off`, `/status` handlers are provided. Slash-command registration, task dispatch, result ingestion, report generation, and robust authorization/rate limiting still need implementation and testing before production use.

## Deploy
1. Create a D1 database named `hermes-rfp-db`.
2. Run `schema.sql` in the D1 console.
3. Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.jsonc`.
4. Run `npm install` and `npm run deploy` from this directory, or configure Cloudflare Git deployment with this as the root.
5. Configure Worker secrets: `DISCORD_PUBLIC_KEY`, `DISCORD_APPLICATION_ID`, `DISCORD_BOT_TOKEN`, `DISCORD_ALLOWED_USER_ID`, `INTERNAL_TOKEN`.
6. Set Discord Interactions Endpoint URL to `https://YOUR-WORKER/discord/interactions`.

Do not expose the Worker or enable research until command registration and remaining endpoints are implemented and tested.
