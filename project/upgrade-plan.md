# Upgrade Plan — Agency Lead Research & Verification System

## 1. Existing architecture assessment (audit result)

| Area | Finding |
|---|---|
| Stack | Cloudflare Worker (`worker/src/index.js`, no framework) + D1 (SQLite) + dependency-free vanilla JS dashboard + GitHub Actions runner invoking the Hermes Agent CLI. |
| Database | 7 tables: `agent_state`, `tasks`, `research_records` (legacy, JSON blob), `conversations`, `messages`, `task_chat_links`, `auth_attempts`. Migration `0001` is additive. |
| Auth | Single admin password, HMAC-signed HttpOnly cookie, login rate limit. Internal runner routes use a bearer token. Sound; reused unchanged. |
| Agent workflow | Chat message -> `tasks` row -> runner claims one task -> Hermes -> result stored as a chat message. No structured extraction. |
| Complete | Auth, chat, task queue, ON/OFF switch, runner claim/complete, migration safety. |
| Incomplete | `research_records` is never written by anything. No lead tables, scoring, dedupe, suppression, scheduler, run log, report, CSV, tests. |
| Bugs / doc drift | (1) README says runner runs every 15 min and deploy runs on push, but both workflows are `workflow_dispatch` only. (2) `schema.sql` duplicates migration `0001`. (3) Docs/prompts tell the agent to "prepare outreach drafts" - forbidden by the new spec. (4) Prompts say Elementor must not be verified; new spec records Elementor evidence. (5) `research_records` shape is RFP-only. |
| Duplication | `schema.sql` == `migrations/0001`. Nothing else. |
| Reusable | All of it: auth, D1 binding, runner pattern, dashboard shell/CSS, deploy workflow. |

## 2. Decisions

* **Keep the stack.** No framework, no second app. Everything is added to `worker/`.
* **Additive migration `0002`** only. No existing table is altered or dropped; legacy `research_records` is read by duplicate detection.
* **Agent proposes, Worker disposes.** The Hermes runner only *discovers/enriches* and posts a structured JSON payload. The Worker validates evidence rules, deduplicates, verifies emails (DNS only), scores and persists. This separates discovery / enrichment / qualification / persistence, and means the model cannot write an unsupported claim into the database: evidence-less claims are downgraded or dropped by code.
* **Run lock in the database** (`research_runs.active_flag` + partial unique index) so two runs can never overlap; scheduled runs are idempotent per UTC date.
* **Research only.** No email drafting/sending/mailbox code exists. Email "verification" is syntax + DNS MX over DNS-over-HTTPS; it never contacts a mailbox. Paid providers are not wired in.

## 3. Work breakdown

1. Migration `0002_agency_leads.sql` (+ suppression seed) and refreshed `schema.sql`.
2. `worker/src/lib/*`: normalize, dedupe, email, scoring, validate, ingest, runs, queries, csv, report.
3. API routes (`routes/leads.js`) + internal runner routes; wire into `index.js`.
4. Dashboard: overview, agency table with filters/sort/CSV, lead detail, runs/reports, suppression list.
5. Daily workflow (`daily-research.yml`) + `scripts/research_runner.py`; new prompt.
6. Tests (`node --test`) incl. an in-memory D1 shim over `node:sqlite`.
7. Docs: README, AGENTS, methodology, security, Bengali README note, limitations.
