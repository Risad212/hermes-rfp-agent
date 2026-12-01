# Architecture

## Components

1. `worker/public/`: static single-page dashboard.
2. `worker/src/index.js`: Cloudflare Worker HTTP API, login/session verifier, queue API, task callbacks.
3. Cloudflare D1: `agent_state`, `tasks`, `research_records`, `conversations`, `messages`, `task_chat_links`, `auth_attempts`.
4. `.github/workflows/hermes-runner.yml`: scheduled/manual ephemeral Hermes runner.
5. `.github/workflows/deploy-worker.yml`: migrations + Worker deployment on source changes.

## Request lifecycle

1. User logs in; Worker checks `ADMIN_PASSWORD` and issues a signed HttpOnly cookie.
2. User submits a research request; Worker stores a user message and a queued task in D1.
3. Worker may dispatch the GitHub Actions workflow if `GH_ACTIONS_TOKEN` is configured. Otherwise the 15-minute schedule discovers it.
4. Runner calls `/internal/claim`; Worker returns one task only if agent state is ON.
5. Runner builds a research prompt and invokes Hermes once using the configured provider/model.
6. Runner posts the result to `/internal/complete`; Worker saves assistant message and task status.
7. Dashboard polls for new messages and task state.

## Execution model

This is scheduled/on-demand cloud compute, not a persistent always-running process. GitHub-hosted runners are temporary. Scheduled starts can be delayed, and GitHub may disable scheduled workflows for inactive public repositories. Use manual `workflow_dispatch` as a recovery path.

## Security boundaries

- Browser sees only a session cookie, never provider credentials or internal token.
- Worker secrets: `ADMIN_PASSWORD`, `SESSION_SECRET`, `INTERNAL_TOKEN`, optionally `GH_ACTIONS_TOKEN`.
- Runner secrets: `WORKER_URL`, `WORKER_INTERNAL_TOKEN`, provider API key(s).
- Internal endpoints accept only the shared bearer token.
- All D1 statements are parameterized.
