# Cloudflare Worker

This directory deploys the Hermes private web chat, its API, and the static dashboard.

- Main entry: `src/index.js`
- Static UI: `public/`
- D1 binding: `DB` → `hermes-rfp-db`
- D1 migrations: `migrations/`

Local commands:

```bash
npm install
npm run dev
npm run db:migrate:remote
npm run deploy
```

Required Cloudflare Worker Secret: `INTERNAL_TOKEN`. Optional: `GH_ACTIONS_TOKEN`. Dashboard password authentication is temporarily disabled in this patch.

The old Discord interaction endpoint is no longer used. The browser dashboard is the control interface.


## Temporary passwordless dashboard mode

The dashboard login/password has been removed temporarily. All `/api/*` dashboard endpoints are now publicly accessible to anyone who has the dashboard URL. This includes viewing leads and changing dashboard data/settings. The `/internal/*` runner endpoints remain protected by `INTERNAL_TOKEN`. Do not share the dashboard URL while passwordless mode is enabled. Restore dashboard authentication before using this on a public or shared URL.
