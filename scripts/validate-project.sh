#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
node --check "$ROOT/worker/src/index.js"
python3 - "$ROOT/worker/migrations/0001_initial.sql" <<'SCHEMA_CHECK'
import sqlite3, sys
sql = open(sys.argv[1], encoding='utf-8').read()
db = sqlite3.connect(':memory:')
db.executescript("""
CREATE TABLE agent_state (id INTEGER PRIMARY KEY CHECK (id=1), enabled INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_summary TEXT);
CREATE TABLE tasks (id TEXT PRIMARY KEY, request TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, result_json TEXT);
CREATE INDEX idx_tasks_status_created ON tasks(status, created_at);
CREATE TABLE research_records (id TEXT PRIMARY KEY, agency_name TEXT NOT NULL, project_title TEXT, buyer TEXT, evidence_status TEXT NOT NULL DEFAULT 'Pending', record_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
INSERT INTO agent_state(id, enabled) VALUES (1, 0);
""")
db.executescript(sql)
assert db.execute('SELECT COUNT(*) FROM agent_state').fetchone()[0] == 1
for table in ('conversations','messages','task_chat_links','auth_attempts'):
    db.execute(f'SELECT * FROM {table} LIMIT 0')
print('D1 migration SQL passed against the previous schema.')
SCHEMA_CHECK
python3 - "$ROOT/worker/wrangler.jsonc" "$ROOT/worker/package.json" <<'CONFIG_CHECK'
import json, sys, re
config = open(sys.argv[1], encoding='utf-8').read()
config = re.sub(r'//.*', '', config)
json.loads(config)
json.load(open(sys.argv[2], encoding='utf-8'))
print('Wrangler config and package.json parse successfully.')
CONFIG_CHECK
echo "Project validation passed."
