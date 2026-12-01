# Security
- Never commit provider API keys, Discord tokens, GitHub tokens, internal tokens, Gmail exports, or private lead datasets.
- Store secrets in GitHub Actions Secrets or Cloudflare Worker Secrets.
- Restrict Discord commands to the configured operator user and private server.
- Use read-only Gmail access if/when Gmail integration is implemented.
- Do not scrape LinkedIn or bypass access controls.
- Do not automatically send outreach.
