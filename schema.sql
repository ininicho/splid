CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
-- kind 'payment': paid_by is who paid back, its single share is who received.
CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('expense', 'payment')),
  description TEXT NOT NULL,
  paid_by INTEGER NOT NULL REFERENCES members(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS shares (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id),
  cents INTEGER NOT NULL,
  PRIMARY KEY (entry_id, member_id)
);
