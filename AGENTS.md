# Agent Instructions

This repository is a private **Agency Lead Research & Verification System** (research only) for an independent WordPress & Elementor developer. Cloudflare Worker + D1 control plane, GitHub Actions runner calling Hermes Agent, vanilla-JS dashboard.

## Product intent

- Discover, research, qualify, verify and track digital agencies (USA first) that could realistically collaborate with the developer.
- RFP research is one separate qualification dimension, not the whole product.
- **Research only.** No email drafting/sending, no mailbox connection, no outreach, no follow-ups, no LinkedIn messaging, no contacting companies. Do not add such features.

## Research standards

- Every capability, person, email, project, RFP and collaboration claim needs a source URL. The Worker (`src/lib/validate.js`) downgrades or drops unsourced claims; do not bypass it.
- Four separate dimensions: Partnership Fit, RFP Qualification, Collaboration Evidence, Contact Verification.
- RFP "Confirmed Winner/Contract Award" only with buyer-side evidence (buyer notice, official procurement portal, signed contract, board minutes, spending database). Case studies, testimonials, portfolios, directories and press releases are not proof. Amendments/renewals/sole-source follow-ons are not new wins.
- Elementor/WooCommerce are Verified only with a source that states it.
- Never guess emails, owners, LinkedIn URLs, contract values or dates. Never scrape LinkedIn or bypass logins.
- Email verification = syntax + official-source + DNS MX only. Catch-all/Risky(mailbox)/Provider Verified require a real provider and are never set automatically. No test emails. No paid credits without explicit owner authorisation.
- Do not assume an agency needs external developers.

## Technical standards

- Keep secrets out of source control and browser JavaScript. Browser API routes need a signed session (except login/health); `/internal/*` needs `INTERNAL_TOKEN`.
- Parameterised D1 SQL only; whitelist sort columns; bound text sizes; use `textContent` in the UI.
- Migrations are additive and idempotent. Never delete data. Seeded suppression entries are permanent.
- Agent proposes, Worker disposes: discovery/enrichment (Hermes) -> validate -> dedupe -> verify -> score -> atomic persist (Worker).
- One active run at a time (`research_runs.active_flag`); scheduled runs idempotent per UTC day; max 5 new leads per run.
- Run `npm test` in `worker/` and `scripts/validate-project.sh` before committing.
