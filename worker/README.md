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

Required Cloudflare Worker Secrets: `ADMIN_PASSWORD`, `SESSION_SECRET`, `INTERNAL_TOKEN`. Optional: `GH_ACTIONS_TOKEN`.

The old Discord interaction endpoint is no longer used. The browser dashboard is the control interface.
