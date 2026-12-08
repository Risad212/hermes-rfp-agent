# Agency Lead Research & Verification System

A private, **research-only** platform that discovers, researches, qualifies, verifies and tracks digital agencies (USA first) that could collaborate with an independent WordPress & Elementor developer. It keeps an evidence-backed lead database: every claim has a source URL, duplicates and previously researched agencies are blocked, and nothing is ever sent to anyone.

> **No email drafting, sending, mailbox connection, outreach, follow-ups or LinkedIn messaging exists in this project, by design.** `scripts/validate-project.sh` fails if email/mailbox code appears.

Upgrade history and the original audit: [`project/upgrade-plan.md`](project/upgrade-plan.md).

## Architecture

| Layer | Tech | Role |
|---|---|---|
| Dashboard | Static HTML/CSS/vanilla JS (`worker/public`) | Overview, lead table, filters, details drawer, runs/reports, suppression list, chat |
| Control plane | Cloudflare Worker (`worker/src`) | Auth, API, validation, dedupe, email checks, scoring, persistence, run lock |
| Database | Cloudflare D1 (SQLite) | Migrations `0001` (original) + `0002` (leads) - additive only |
| Research agent | GitHub Actions + Hermes Agent CLI | Discovery/enrichment only; posts structured JSON to the Worker |

**Agent proposes, Worker disposes.** The model cannot write an unsupported claim into the database: `worker/src/lib/validate.js` downgrades or drops anything without a source (e.g. an RFP "win" backed only by a case study becomes *Unverified*; a guessed email is rejected).

```
Daily/manual trigger -> claim run (DB lock) -> Hermes discovers + researches -> POST /internal/runs/:id/ingest
   -> validate evidence -> duplicate + suppression check -> email checks (syntax/official/MX)
   -> score -> keep top 5 -> atomic save -> report -> release lock
```

## Qualification (four separate dimensions)

1. **Partnership Fit** - score /100: WordPress 35, Elementor 15, WooCommerce 10, technical relevance 20, size/delivery 10, collaboration 10. High >= 70, Medium >= 45, Low >= 20. No *verified* WordPress or 500+ staff = Disqualified (not saved). Each score stores a written explanation.
2. **RFP Qualification** - Confirmed Winner / Confirmed Contract Award only with buyer-side evidence (buyer notice, official procurement portal, signed contract, board minutes, spending database). Also Shortlisted, Submitted/Bid Participated, Listed Vendor, Unverified.
3. **Collaboration Evidence** - Confirmed External Collaboration, Public Contractor Opportunity, Staff Augmentation Signal, Potential Capacity Need, No Public Evidence (source required).
4. **Contact Verification** - decision maker with employment evidence + email status.

An agency can be High Fit with no RFP evidence.

## Email verification (no mailbox is ever contacted)

Statuses: Officially Published, Syntax Valid, Domain/MX Verified, Provider Verified, Catch-all, Risky, Invalid, Not Verified. Automatic checks: syntax, "published on the agency's own domain", and DNS MX via free DNS-over-HTTPS. Free-mail addresses are rejected. **Catch-all and Provider Verified need a real verification provider; none is wired in, so they are never set automatically** (no paid credits are spent). Full per-check history is stored.

## Duplicate detection & suppression

Checked on company name (case/legal-suffix/diacritic/ampersand-insensitive), domain, company LinkedIn, decision-maker LinkedIn and email, against agencies, contacts, legacy `research_records`, the suppression list and earlier disqualified leads. The 29 previously researched agencies are seeded as a **permanent** suppression list (cannot be deleted). You can add/import more or reject a lead (auto-suppresses it) from the dashboard.

## Daily research

- `.github/workflows/daily-research.yml`: daily 02:00 UTC run (honours the dashboard **Agent ON/OFF** switch) + hourly pick-up of runs queued by **Run research now**.
- One active run at a time (database lock); scheduled runs idempotent per UTC day; stale runs auto-released after 90 min; failed runs can retry.
- Max **5** new leads per run, best-scoring kept; fewer when evidence is thin. Each run produces a report (summary, leads with evidence links, rejected/duplicate list, unverified details, limitations, next opportunities).

## Setup

```bash
cd worker && npm install
npm test                                         # 44 tests
npx wrangler d1 migrations apply DB --remote     # applies 0002 on top of your existing data (nothing deleted)
npx wrangler deploy
```
Or run **Actions -> Deploy Cloudflare Worker** (manual). Deploy is `workflow_dispatch` only.

**Worker secrets:** `ADMIN_PASSWORD`, `SESSION_SECRET` (>=32 chars), `INTERNAL_TOKEN`; optional `GH_ACTIONS_TOKEN` (instant "Run research now").
**Worker vars** (in `wrangler.jsonc`): `GH_OWNER`, `GH_REPO`, `GH_WORKFLOW_FILE`, `GH_RESEARCH_WORKFLOW_FILE`, `GH_REF`, `TARGET_COUNTRIES` (default `United States`; empty = all markets).
**GitHub secrets:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `WORKER_URL`, `WORKER_INTERNAL_TOKEN` (= `INTERNAL_TOKEN`), model key (`OPENROUTER_API_KEY` or other). **Variables:** `HERMES_PROVIDER`, `HERMES_MODEL`. Optional search keys: `BRAVE_SEARCH_API_KEY`, `TAVILY_API_KEY`.

Then open the Worker URL, sign in, turn the agent **ON** (daily runs) or press **Run research now**. See `README-BN.md` for the Bengali walkthrough.

## Integrations requiring your authentication

Cloudflare (API token + account ID), GitHub (Actions secrets; optional fine-grained dispatch token), an LLM provider key for Hermes, optional search API keys. Nothing else - no email, LinkedIn or paid enrichment accounts.

## Tests

`cd worker && npm test` covers scoring, duplicate/suppression detection, email verification states, evidence validation, run locking/scheduling idempotency, ingest atomicity, daily cap, API auth, CSV export and the complete run lifecycle on an in-memory SQLite D1 shim. `scripts/validate-project.sh` also runs the runner-script tests and the research-only guard. Execution logs: `research_runs`, `run_candidates` (every candidate and its outcome), `audit_log`.

## Known limitations

- **Not yet run against live Cloudflare/GitHub/Hermes.** Everything was verified locally (44 automated tests + a headless-browser pass of the dashboard). The Hermes CLI flags (`--query-file`, `--oneshot`, `--toolsets`) carry over from the original workflow and were not re-verified against the current CLI; first live run should be a manual dispatch.
- Research quality depends on the model/search provider you configure. The system rejects unsupported claims but cannot make a weak model find good agencies; expect fewer than 5 leads on some days.
- Email checks stop at DNS MX. Catch-all/mailbox-level verification needs a provider you authorise.
- GitHub scheduled workflows can be delayed or disabled on inactive repos; use manual dispatch as recovery. Not a 24/7 process.
- Single owner login; no roles. LinkedIn is never scraped (only public URLs supplied with evidence are stored).
- Size is rarely published reliably; unknown size scores neutrally.
- Legacy RFP chat and `research_records` remain for backward compatibility (read-only for dedupe).
