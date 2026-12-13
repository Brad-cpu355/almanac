CREATE TABLE IF NOT EXISTS renewals (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','shared')),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  provider TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Other',
  renewal_date TEXT NOT NULL,
  recurrence_months INTEGER CHECK (recurrence_months IS NULL OR recurrence_months BETWEEN 1 AND 120),
  cost_ore INTEGER CHECK (cost_ore IS NULL OR cost_ore >= 0),
  cancellation_deadline TEXT,
  reminder_days INTEGER NOT NULL DEFAULT 30 CHECK (reminder_days BETWEEN 0 AND 365),
  auto_renew INTEGER CHECK (auto_renew IS NULL OR auto_renew IN (0,1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','review','cancelled','completed')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (cancellation_deadline IS NULL OR cancellation_deadline <= renewal_date)
);
CREATE INDEX IF NOT EXISTS renewals_owner ON renewals(owner_email, visibility);
CREATE INDEX IF NOT EXISTS renewals_date ON renewals(status, renewal_date);
CREATE TABLE IF NOT EXISTS renewal_history (
  id TEXT PRIMARY KEY,
  renewal_id TEXT NOT NULL REFERENCES renewals(id) ON DELETE CASCADE,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('renewed','cancelled','completed')),
  previous_renewal_date TEXT NOT NULL,
  previous_cost_ore INTEGER,
  recorded_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS renewal_history_agreement ON renewal_history(renewal_id, recorded_at);
