-- Full current schema = migrations/0001 + 0002 (reference only; apply via migrations).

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

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL DEFAULT 'New research',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversations(updated_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content TEXT NOT NULL,
  task_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation_created ON messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS task_chat_links (
  task_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_message_id TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS auth_attempts (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Agency Lead Research & Verification System. ADDITIVE ONLY: no existing table is altered or dropped.
-- Legacy tables (agent_state, tasks, research_records, conversations, ...) are untouched.

CREATE TABLE IF NOT EXISTS research_runs (
  id TEXT PRIMARY KEY,
  trigger TEXT NOT NULL CHECK (trigger IN ('scheduled','manual')),
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','completed','failed')),
  active_flag INTEGER NOT NULL DEFAULT 0,          -- 1 while queued/running: enforces a single active run
  idempotency_key TEXT,                            -- scheduled:YYYY-MM-DD
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at TEXT,
  finished_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  stats_json TEXT,
  report_md TEXT,
  notes_json TEXT,                                 -- limitations / next opportunities supplied by the agent
  error TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_research_runs_active ON research_runs(active_flag) WHERE active_flag = 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_research_runs_key ON research_runs(idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status != 'failed';
CREATE INDEX IF NOT EXISTS idx_research_runs_requested ON research_runs(requested_at DESC);

CREATE TABLE IF NOT EXISTS agencies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  domain TEXT NOT NULL,
  website TEXT NOT NULL,
  country TEXT,
  state TEXT,
  city TEXT,
  linkedin_url TEXT,
  linkedin_normalized TEXT,
  size_label TEXT,
  employee_count INTEGER,
  description TEXT,
  services_json TEXT NOT NULL DEFAULT '[]',
  -- Denormalised evidence summary (source of truth: agency_capabilities / rfp_records / ...) for fast filtering.
  wordpress_status TEXT NOT NULL DEFAULT 'Not Found',
  wordpress_source_url TEXT,
  elementor_status TEXT NOT NULL DEFAULT 'Not Found',
  elementor_source_url TEXT,
  woocommerce_status TEXT NOT NULL DEFAULT 'Not Found',
  woocommerce_source_url TEXT,
  collaboration_status TEXT NOT NULL DEFAULT 'No Public Evidence',
  rfp_status TEXT NOT NULL DEFAULT 'No RFP Evidence',
  email_status TEXT NOT NULL DEFAULT 'No Email',
  primary_contact_name TEXT,
  primary_contact_position TEXT,
  primary_email TEXT,
  -- Qualification (Partnership Fit is kept separate from RFP / collaboration / contact dimensions).
  fit TEXT NOT NULL DEFAULT 'Low Fit',
  fit_score INTEGER NOT NULL DEFAULT 0,
  fit_explanation TEXT,
  research_status TEXT NOT NULL DEFAULT 'Needs Review',
  notes TEXT,
  source_run_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_researched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_agencies_domain ON agencies(domain);
CREATE INDEX IF NOT EXISTS idx_agencies_norm_name ON agencies(normalized_name);
CREATE INDEX IF NOT EXISTS idx_agencies_linkedin ON agencies(linkedin_normalized);
CREATE INDEX IF NOT EXISTS idx_agencies_fit ON agencies(fit, fit_score DESC);
CREATE INDEX IF NOT EXISTS idx_agencies_updated ON agencies(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_agencies_run ON agencies(source_run_id);

CREATE TABLE IF NOT EXISTS agency_capabilities (
  agency_id TEXT NOT NULL,
  capability TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('Verified','Mentioned','Not Found')),
  source_url TEXT,
  note TEXT,
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (agency_id, capability),
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS agency_projects (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  project_name TEXT NOT NULL,
  live_url TEXT,
  case_study_url TEXT,
  description TEXT,
  technologies_json TEXT NOT NULL DEFAULT '[]',
  technologies_verified INTEGER NOT NULL DEFAULT 0,
  involvement_evidence TEXT,
  relevance TEXT,
  source_url TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_projects_agency ON agency_projects(agency_id);

CREATE TABLE IF NOT EXISTS decision_makers (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  position TEXT,
  priority_rank INTEGER NOT NULL DEFAULT 99,
  linkedin_url TEXT,
  linkedin_normalized TEXT,
  profile_url TEXT,
  evidence_url TEXT,
  evidence_note TEXT,
  employment_checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_dm_agency ON decision_makers(agency_id);
CREATE INDEX IF NOT EXISTS idx_dm_linkedin ON decision_makers(linkedin_normalized);

CREATE TABLE IF NOT EXISTS contact_emails (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  decision_maker_id TEXT,
  email TEXT NOT NULL,
  contact_person TEXT,
  domain TEXT NOT NULL,
  source_url TEXT NOT NULL,
  discovered_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  verified_at TEXT,
  verification_provider TEXT,
  verification_status TEXT NOT NULL DEFAULT 'Not Verified'
    CHECK (verification_status IN ('Officially Published','Syntax Valid','Domain/MX Verified','Provider Verified','Catch-all','Risky','Invalid','Not Verified')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_contact_email ON contact_emails(email);

CREATE TABLE IF NOT EXISTS email_verification_history (
  id TEXT PRIMARY KEY,
  email_id TEXT NOT NULL,
  status TEXT NOT NULL,
  provider TEXT NOT NULL,
  detail TEXT,
  checked_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (email_id) REFERENCES contact_emails(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_email_hist ON email_verification_history(email_id, checked_at);

CREATE TABLE IF NOT EXISTS rfp_records (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  buyer TEXT,
  rfp_name TEXT NOT NULL,
  rfp_source_url TEXT,
  award_source_url TEXT,
  award_source_type TEXT,
  winning_agency TEXT,
  award_date TEXT,
  contract_value TEXT,
  technologies TEXT,
  classification TEXT NOT NULL,
  evidence_note TEXT,
  downgrade_reason TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_rfp_agency ON rfp_records(agency_id);

CREATE TABLE IF NOT EXISTS collaboration_evidence (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  classification TEXT NOT NULL,
  summary TEXT,
  source_url TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_collab_agency ON collaboration_evidence(agency_id);

CREATE TABLE IF NOT EXISTS research_sources (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  run_id TEXT,
  url TEXT NOT NULL,
  title TEXT,
  retrieved_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (agency_id) REFERENCES agencies(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_sources_agency_url ON research_sources(agency_id, url);

-- Permanent suppression list. `value` is already normalised (see src/lib/normalize.js).
CREATE TABLE IF NOT EXISTS suppressed_entities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('name','domain','linkedin','email')),
  value TEXT NOT NULL,
  label TEXT,
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('seed','manual','import','rejected','auto-disqualified')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_suppressed ON suppressed_entities(kind, value);

-- Every candidate processed by a run and what happened to it.
CREATE TABLE IF NOT EXISTS run_candidates (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  name TEXT,
  domain TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('saved','duplicate','suppressed','rejected','disqualified','capped')),
  reason TEXT,
  matched_on TEXT,
  agency_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_run_candidates_run ON run_candidates(run_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  detail_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at DESC);

-- Seed: previously researched agencies (permanent suppression). Generated from SUPPRESSION_SEED_NAMES.
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-01', 'name', 'noble studios', 'Noble Studios', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-02', 'name', 'rivers agency', 'Rivers Agency', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-03', 'name', 'heroic agency', 'Heroic Agency', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-04', 'name', 'digital pulp', 'Digital Pulp', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-05', 'name', 'agileana', 'Agileana', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-06', 'name', 'vandalia digital', 'Vandalia Digital', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-07', 'name', 'daruma tech', 'Daruma Tech', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-08', 'name', 'ascedia', 'Ascedia', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-09', 'name', 'kalamuna', 'Kalamuna', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-10', 'name', 'bosha', 'Boshā', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-11', 'name', 'mbd', 'MBD', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-12', 'name', 'harlo interactive', 'Harlo Interactive', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-13', 'name', 'agency squid', 'Agency Squid', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-14', 'name', 'cylogy', 'Cylogy', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-15', 'name', 'computools', 'Computools', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-16', 'name', 'wolf and whale', 'Wolf&Whale', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-17', 'name', 'jsl marketing and web design', 'JSL Marketing & Web Design', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-18', 'name', 'm16 marketing', 'M16 Marketing', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-19', 'name', 'isadora agency', 'Isadora Agency', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-20', 'name', 'mighty citizen', 'Mighty Citizen', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-21', 'name', 'instazoid digital solutions', 'Instazoid Digital Solutions', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-22', 'name', 'web aika', 'Web Aika LLC', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-23', 'name', 'invicta web design', 'Invicta Web Design', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-24', 'name', 'countable web productions', 'Countable Web Productions', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-25', 'name', 'websmith group', 'The WebSmith Group', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-26', 'name', 'startify solutions', 'Startify Solutions', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-27', 'name', 'nu haus digital', 'NU HAUS Digital', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-28', 'name', 'mocha designs', 'Mocha Designs', 'Previously researched agency', 'seed');
INSERT OR IGNORE INTO suppressed_entities (id, kind, value, label, reason, source) VALUES ('seed-29', 'name', 'wicked websites', 'Wicked Websites', 'Previously researched agency', 'seed');
