CREATE TABLE IF NOT EXISTS agent_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_summary TEXT
);
INSERT OR IGNORE INTO agent_state (id, enabled) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  request TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  result_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_tasks_status_created ON tasks(status, created_at);

CREATE TABLE IF NOT EXISTS research_records (
  id TEXT PRIMARY KEY,
  agency_name TEXT NOT NULL,
  project_title TEXT,
  buyer TEXT,
  evidence_status TEXT NOT NULL DEFAULT 'Pending',
  record_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
