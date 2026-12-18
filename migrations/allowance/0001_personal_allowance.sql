CREATE TABLE IF NOT EXISTS allowance_accounts (
  owner TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (owner, id)
);

CREATE TABLE IF NOT EXISTS allowance_settings (
  owner TEXT PRIMARY KEY NOT NULL,
  monthly_ore INTEGER NOT NULL CHECK (monthly_ore >= 0)
);

CREATE TABLE IF NOT EXISTS allowance_rules (
  owner TEXT NOT NULL,
  pattern TEXT NOT NULL,
  include INTEGER NOT NULL CHECK (include IN (0, 1)),
  PRIMARY KEY (owner, pattern)
);

CREATE TABLE IF NOT EXISTS allowance_imports (
  owner TEXT NOT NULL,
  account_id TEXT NOT NULL,
  id TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  submitted INTEGER NOT NULL,
  inserted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (owner, account_id, id),
  FOREIGN KEY (owner, account_id) REFERENCES allowance_accounts (owner, id)
);

CREATE TABLE IF NOT EXISTS allowance_transactions (
  owner TEXT NOT NULL,
  account_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  import_id TEXT NOT NULL,
  booked_on TEXT NOT NULL,
  description TEXT NOT NULL,
  search_text TEXT NOT NULL,
  amount_ore INTEGER NOT NULL,
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0, 1)),
  PRIMARY KEY (owner, account_id, source_id),
  FOREIGN KEY (owner, account_id, import_id) REFERENCES allowance_imports (owner, account_id, id)
);

CREATE INDEX IF NOT EXISTS allowance_transactions_month
  ON allowance_transactions (owner, removed, booked_on);
CREATE INDEX IF NOT EXISTS allowance_transactions_import
  ON allowance_transactions (owner, account_id, import_id);

-- Separate classifications preserve all existing transaction rows and import IDs.
CREATE TABLE IF NOT EXISTS allowance_transaction_categories (
  owner TEXT NOT NULL,
  account_id TEXT NOT NULL,
  source_id TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('allowance','groceries','restaurants','fuel','work-travel','excluded')),
  PRIMARY KEY (owner, account_id, source_id),
  FOREIGN KEY (owner, account_id, source_id) REFERENCES allowance_transactions (owner, account_id, source_id)
);

CREATE TABLE IF NOT EXISTS allowance_category_rules (
  owner TEXT NOT NULL,
  pattern TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('allowance','groceries','restaurants','fuel','work-travel','excluded')),
  PRIMARY KEY (owner, pattern)
);
