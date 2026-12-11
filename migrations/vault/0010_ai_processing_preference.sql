-- Preserve existing processing behaviour; new uploads may explicitly opt out.
ALTER TABLE vault_documents ADD COLUMN ai_processing_enabled INTEGER NOT NULL DEFAULT 1 CHECK(ai_processing_enabled IN (0,1));
