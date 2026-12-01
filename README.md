# Hermes RFP Agent — Private Web Chat

A self-hosted-style, Cloudflare-hosted control panel for a scheduled Hermes Agent research runner.

> **Project status:** this is a deployable MVP scaffold, not a fully activated autonomous service. It provides the private web chat UI, single-owner password login, D1-backed conversations/tasks, a secured worker API, and GitHub Actions workflows. You must configure secrets, migrate D1, deploy the Worker, and configure an LLM provider before research can run.

## Architecture

- **Web UI:** static HTML/CSS/JS served by Cloudflare Workers Static Assets.
- **Control plane:** Cloudflare Worker (`worker/src/index.js`).
- **Database:** Cloudflare D1. The migration is additive and preserves the existing `agent_state`, `tasks`, and `research_records` tables created in the earlier setup.
- **Agent runner:** GitHub Actions installs the official Hermes Agent CLI and processes one queued task per run.
- **No chat provider dependency:** no Discord or Slack integration is used. Access is through your own browser dashboard.
- **No automatic email sending:** the agent may prepare outreach drafts, but this project does not send emails.

## Repository layout

```text
.
├── .github/workflows/
│   ├── deploy-worker.yml
│   └── hermes-runner.yml
├── dashboard-notes/
├── project/
├── prompts/
├── scripts/
├── skills/
└── worker/
    ├── migrations/0001_initial.sql
    ├── public/              # private dashboard assets served by Worker
    ├── src/index.js         # API, session auth, D1 and internal runner endpoints
    ├── package.json
    └── wrangler.jsonc
```

## What works in this MVP

- Login with one admin password stored as a Cloudflare secret.
- Signed, HttpOnly, Secure, SameSite=Strict session cookie.
- Create conversations and submit research tasks from the browser.
- Pause/resume agent execution from the dashboard.
- D1-backed chat history and task status.
- Authenticated internal endpoints for the runner to claim and complete tasks.
- Optional immediate GitHub Actions dispatch when a GitHub Actions token is configured; otherwise the scheduled runner checks the queue every 15 minutes.

## What is not yet complete

- No guaranteed 24/7 persistent process. GitHub Actions starts a temporary runner on schedule or manual dispatch, processes one task, then shuts down.
- A model-provider API key and a model ID are required. Provider usage may cost money; free availability/limits are not guaranteed.
- Research records are not yet automatically extracted into normalized rows. Research output is saved in the conversation and task result; structured record extraction is a follow-up milestone.
- No multi-user accounts, team roles, file upload, or automatic email sending.
- This has not been deployed to your Cloudflare account from this ZIP. You must apply the deployment steps below.

## Quick setup

Read **[README-BN.md](README-BN.md)** first for the beginner-friendly setup instructions.

### 1. D1 migration

The existing database is named `hermes-rfp-db` and its ID is already entered in `worker/wrangler.jsonc`:

`3c647e42-383a-4e85-874e-8c2b57ea9c30`

From the `worker/` directory:

```bash
npm install
npx wrangler d1 migrations apply DB --remote
```

The migration uses `CREATE TABLE IF NOT EXISTS` for the earlier tables and adds the new conversations/messages/link/auth tables. It does not delete existing records.

### 2. Cloudflare Worker secrets

In Cloudflare Dashboard → Workers & Pages → `hermes-rfp-control` → Settings → Variables and Secrets, add these as **Secret** values:

| Name | Required | Purpose |
|---|---:|---|
| `ADMIN_PASSWORD` | Yes | Password for the private web dashboard. Use a unique strong password. |
| `SESSION_SECRET` | Yes | Random secret, minimum 32 characters, used to sign session cookies. |
| `INTERNAL_TOKEN` | Yes | Shared secret between Worker and GitHub Actions runner. |
| `GH_ACTIONS_TOKEN` | Optional | Fine-grained GitHub token with Actions: Read and write, for immediate workflow dispatch. |

These should be **Variables** (not secrets):

| Name | Value |
|---|---|
| `GH_OWNER` | `Risad212` |
| `GH_REPO` | `hermes-rfp-agent` |
| `GH_WORKFLOW_FILE` | `hermes-runner.yml` |
| `GH_REF` | `main` |

The D1 binding must be named `DB` and point to `hermes-rfp-db`. The existing binding should already be present.

Generate random secrets on macOS/Linux with:

```bash
openssl rand -hex 32
```

Use three separate generated values for `SESSION_SECRET`, `INTERNAL_TOKEN`, and (optionally) an independent password manager-generated value for `ADMIN_PASSWORD`.

### 3. GitHub repository secrets and variables

In GitHub → repository → Settings → Secrets and variables → Actions:

**Secrets**

| Name | Value |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with permission to deploy this Worker and manage its D1 database. |
| `CLOUDFLARE_ACCOUNT_ID` | Your Cloudflare account ID. |
| `WORKER_URL` | `https://hermes-rfp-control.mdresad704.workers.dev` |
| `WORKER_INTERNAL_TOKEN` | The exact same value as Cloudflare's `INTERNAL_TOKEN`. |
| `OPENROUTER_API_KEY` | API key for the chosen model provider (or configure another provider and adjust workflow env). |

**Variables**

| Name | Example | Notes |
|---|---|---|
| `HERMES_PROVIDER` | `openrouter` | Provider identifier supported by Hermes. |
| `HERMES_MODEL` | Your chosen provider model ID | Must be valid for your provider/account. |

The example runner passes `OPENROUTER_API_KEY` to Hermes. For another provider, add the appropriate provider secret to `hermes-runner.yml` and follow the current Hermes provider documentation.

### 4. Deploy Worker from GitHub Actions

The workflow `.github/workflows/deploy-worker.yml` deploys the Worker and applies D1 migrations whenever relevant files are pushed to `main`. It requires the two Cloudflare GitHub secrets listed above.

You can also deploy once manually from the GitHub Actions tab → **Deploy Cloudflare Worker** → **Run workflow**.

### 5. Start using the dashboard

Open the Worker URL:

`https://hermes-rfp-control.mdresad704.workers.dev/`

Log in using `ADMIN_PASSWORD`. Keep the agent **OFF** until the runner and provider are configured. Once configured, turn it ON and submit a small test task.

## Manual runner test

GitHub → Actions → **Hermes research runner** → **Run workflow**. The runner checks whether the agent is enabled and whether a queued task exists. It will exit without processing if the agent is OFF or the queue is empty.

## Safety

- Never commit API keys, tokens, `.env` files, cookies, or passwords.
- Do not expose the internal token in the browser.
- Use only public, lawful research sources. Respect website terms and robots restrictions.
- Require original buyer-side award evidence for confirmed RFP winners. An open RFP or agency portfolio is not proof of an award.
- Never guess contact emails, owners, award values, or project scope.
- Do not automatically send outreach messages.

## References

- Hermes Agent CLI: https://github.com/NousResearch/hermes-agent
- Hermes CLI command reference: https://hermes-agent.nousresearch.com/docs/reference/cli-commands
- Cloudflare Workers Static Assets: https://developers.cloudflare.com/workers/static-assets/
- Cloudflare D1 migrations: https://developers.cloudflare.com/d1/reference/migrations/
- GitHub Actions: https://docs.github.com/actions
