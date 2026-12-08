# Security policy

## Secrets

Never commit API keys, provider credentials, admin passwords, session secrets, internal tokens, Cloudflare tokens, or GitHub tokens. Store them only in Cloudflare Worker Secrets or GitHub Actions Secrets.

## Access model

This MVP uses one admin password and a signed HttpOnly/Secure/SameSite=Strict cookie. It is not a multi-user identity system. Use a long unique password. Consider adding Cloudflare Access as an additional gate before public production use.

## Internal runner API

`/internal/*` requires `Authorization: Bearer <INTERNAL_TOKEN>`. Do not send this token to the dashboard or expose it in client JavaScript.

## Research safety

Use public and permitted sources. Do not bypass logins, scrape restricted services, fabricate facts, or contact companies. This system has no email, mailbox or outreach capability by design. Confirm procurement awards from buyer-side evidence whenever possible.

## Incident response

If a secret is exposed, revoke/rotate it at its provider, update the corresponding Cloudflare/GitHub secret, then redeploy or rerun the workflow as needed.
