# Agent Instructions

This repository builds a private web control panel for Hermes Agent to conduct RFP-based digital-agency research.

## Product intent

- Single-owner web chat control interface; no Discord or Slack integration.
- Cloudflare Worker + D1 control plane, GitHub Actions scheduled/on-demand Hermes runner.
- User is an independent WordPress developer in Bangladesh seeking agencies with verified website-development RFP wins and possible external WordPress delivery collaboration.
- No automatic email sending.

## Research standards

- Confirm winners only from buyer-side award notices, signed contracts, board/committee minutes, official procurement portals, or official spending databases.
- Evidence levels: A = original buyer award/contract; A- = procurement platform identifies awardee but original buyer notice not retrieved; Pending/Needs Manual Review; Excluded.
- Never infer a winner from an open RFP, proposal submission, portfolio, client logo, press claim, or project launch.
- Separate project-specific WordPress scope from general agency WordPress capability.
- Do not infer Elementor scope or require Elementor verification.
- Do not guess owners, LinkedIn URLs, personal emails, contract amounts, dates, or award scope.
- Record canonical source URLs, publication/event dates, verification caveats, and research status.
- Amendments, renewals, and sole-source follow-ons are not new competitive wins.
- Do not scrape LinkedIn, bypass login walls, or circumvent access controls.

## Technical standards

- Keep secrets out of source control and browser JavaScript.
- All browser API routes require a valid signed session except login and health.
- All runner-only routes require `INTERNAL_TOKEN`.
- Use parameterized D1 SQL; validate inputs and bound text sizes.
- Escape or use `textContent` for all untrusted UI strings.
- Preserve existing D1 tables and rows; migrations must be additive.
- Keep task execution idempotent and serialize GitHub runner jobs.
