#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
for f in "$ROOT"/worker/src/*.js "$ROOT"/worker/src/lib/*.js "$ROOT"/worker/src/routes/*.js "$ROOT"/worker/public/*.js; do node --check "$f"; done
echo "JavaScript syntax OK."
python3 - "$ROOT" <<'CONFIG_CHECK'
import json, re, sys, os
root = sys.argv[1]
json.loads(re.sub(r'//.*', '', open(os.path.join(root, 'worker/wrangler.jsonc'), encoding='utf-8').read()))
json.load(open(os.path.join(root, 'worker/package.json'), encoding='utf-8'))
print('Wrangler config and package.json parse successfully.')
CONFIG_CHECK
(cd "$ROOT/worker" && npm test --silent 2>&1 | grep -E "^(#|ℹ) (tests|pass|fail)")
python3 -m unittest "$ROOT/scripts/test_research_runner.py" 2>&1 | tail -1
# Research-only guard: no outbound-email / mailbox code may exist in source.
if grep -rniE "smtp|nodemailer|sendgrid|mailgun|gmail\.googleapis|graph\.microsoft|imap|sendMail|send_email" "$ROOT/worker/src" "$ROOT/worker/public" "$ROOT/scripts"/*.py; then
  echo "FAIL: email/mailbox code found in a research-only project"; exit 1
fi
echo "Research-only guard passed (no email/mailbox code)."
echo "Project validation passed."
