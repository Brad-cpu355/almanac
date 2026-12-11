-- Rebuild both tables so dropping the old parent cannot cascade into retained chunks.
CREATE TABLE vault_documents_new (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'Other' CHECK(category IN ('Renovation & House','Kids & School','Car','Dog','Insurance & Finance','Books','Health & Medical','Other')),
 tags TEXT NOT NULL DEFAULT '[]',
 summary TEXT NOT NULL DEFAULT '',
 r2_key TEXT NOT NULL UNIQUE,
 original_filename TEXT,
 file_type TEXT NOT NULL,
 file_size INTEGER NOT NULL CHECK(file_size >= 0),
 uploaded_by TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 document_date TEXT,
 language TEXT,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','processing','ready','failed','deleting')),
 processing_error TEXT,
 processing_attempts INTEGER NOT NULL DEFAULT 0,
 processing_due_at INTEGER NOT NULL DEFAULT 0,
 processing_token TEXT,
 metadata_edited INTEGER NOT NULL DEFAULT 0,
 category_selected INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE vault_chunks_new (
 chunk_id TEXT PRIMARY KEY,
 document_id TEXT NOT NULL REFERENCES vault_documents_new(id) ON DELETE CASCADE,
 chunk_text TEXT NOT NULL,
 chunk_index INTEGER NOT NULL,
 page_number INTEGER,
 UNIQUE(document_id, chunk_index)
);

INSERT INTO vault_documents_new (
 id, title, category, tags, summary, r2_key, original_filename, file_type, file_size,
 uploaded_by, created_at, updated_at, document_date, language, status, processing_error,
 processing_attempts, processing_due_at, processing_token, metadata_edited, category_selected
)
SELECT id, title, category, tags, summary, r2_key, original_filename, file_type, file_size,
 uploaded_by, created_at, updated_at, document_date, language, status, processing_error,
 processing_attempts, processing_due_at, processing_token, metadata_edited, category_selected
FROM vault_documents;

INSERT INTO vault_chunks_new (chunk_id, document_id, chunk_text, chunk_index, page_number)
SELECT chunk_id, document_id, chunk_text, chunk_index, page_number FROM vault_chunks;

DROP TABLE vault_chunks;
DROP TABLE vault_documents;
ALTER TABLE vault_documents_new RENAME TO vault_documents;
ALTER TABLE vault_chunks_new RENAME TO vault_chunks;

CREATE INDEX idx_vault_category ON vault_documents(category);
CREATE INDEX idx_vault_created ON vault_documents(created_at);
CREATE INDEX idx_vault_chunks_document ON vault_chunks(document_id);
CREATE INDEX idx_vault_processing_due ON vault_documents(status, processing_due_at)
  WHERE status IN ('pending', 'processing');
