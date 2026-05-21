-- PekpikFree LLM provider key pool
-- Stores API keys scraped from github.com/alistaitsacle/free-llm-api-keys
CREATE TABLE IF NOT EXISTS pekpik_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  api_key TEXT NOT NULL UNIQUE,
  model TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled','rate_limited','expired')),
  budget REAL DEFAULT 0,
  rate_limit INTEGER DEFAULT 20,
  expires_at TEXT,
  last_used_at TEXT,
  failure_count INTEGER DEFAULT 0,
  last_error TEXT,
  last_checked_at TEXT,
  last_success_at TEXT,
  heuristic_remaining_budget REAL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pekpik_keys_model ON pekpik_keys(model);
CREATE INDEX IF NOT EXISTS idx_pekpik_keys_status ON pekpik_keys(status);
CREATE INDEX IF NOT EXISTS idx_pekpik_keys_expires ON pekpik_keys(expires_at);