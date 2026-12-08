ALTER TABLE vault_documents ADD COLUMN processing_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vault_documents ADD COLUMN processing_due_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE vault_documents ADD COLUMN processing_token TEXT;
ALTER TABLE vault_documents ADD COLUMN metadata_edited INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_vault_processing_due
  ON vault_documents(status, processing_due_at)
  WHERE status IN ('pending', 'processing');
