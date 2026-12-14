-- Rebuild the category constraint together with the tables that reference documents.
-- Drop the old child tables before the old parent so cascades cannot remove saved links.
CREATE TABLE vault_documents_new (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'Other' CHECK(category IN ('Renovation & House','Kids & School','Car','Dog','Insurance & Finance','Books','Health & Medical','Computers & Tech','Other')),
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
 category_selected INTEGER NOT NULL DEFAULT 0,
 ai_processing_enabled INTEGER NOT NULL DEFAULT 1 CHECK(ai_processing_enabled IN (0,1)),
 pdf_ocr_pages TEXT
);

CREATE TABLE vault_chunks_new (
 chunk_id TEXT PRIMARY KEY,
 document_id TEXT NOT NULL REFERENCES vault_documents_new(id) ON DELETE CASCADE,
 chunk_text TEXT NOT NULL,
 chunk_index INTEGER NOT NULL,
 page_number INTEGER,
 UNIQUE(document_id, chunk_index)
);

CREATE TABLE renewal_documents_new (
 renewal_id TEXT NOT NULL REFERENCES renewals(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES vault_documents_new(id) ON DELETE CASCADE,
 linked_at TEXT NOT NULL,
 PRIMARY KEY(renewal_id, document_id)
);

CREATE TABLE asset_documents_new (
 asset_id TEXT NOT NULL REFERENCES household_assets(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES vault_documents_new(id) ON DELETE CASCADE,
 PRIMARY KEY(asset_id, document_id)
);

INSERT INTO vault_documents_new (
 id, title, category, tags, summary, r2_key, original_filename, file_type, file_size,
 uploaded_by, created_at, updated_at, document_date, language, status, processing_error,
 processing_attempts, processing_due_at, processing_token, metadata_edited, category_selected,
 ai_processing_enabled, pdf_ocr_pages
)
SELECT id, title, category, tags, summary, r2_key, original_filename, file_type, file_size,
 uploaded_by, created_at, updated_at, document_date, language, status, processing_error,
 processing_attempts, processing_due_at, processing_token, metadata_edited, category_selected,
 ai_processing_enabled, pdf_ocr_pages
FROM vault_documents;

INSERT INTO vault_chunks_new (chunk_id, document_id, chunk_text, chunk_index, page_number)
SELECT chunk_id, document_id, chunk_text, chunk_index, page_number FROM vault_chunks;
INSERT INTO renewal_documents_new (renewal_id, document_id, linked_at)
SELECT renewal_id, document_id, linked_at FROM renewal_documents;
INSERT INTO asset_documents_new (asset_id, document_id)
SELECT asset_id, document_id FROM asset_documents;

DROP TABLE asset_documents;
DROP TABLE renewal_documents;
DROP TABLE vault_chunks;
DROP TABLE vault_documents;
ALTER TABLE vault_documents_new RENAME TO vault_documents;
ALTER TABLE vault_chunks_new RENAME TO vault_chunks;
ALTER TABLE renewal_documents_new RENAME TO renewal_documents;
ALTER TABLE asset_documents_new RENAME TO asset_documents;

CREATE INDEX idx_vault_category ON vault_documents(category);
CREATE INDEX idx_vault_created ON vault_documents(created_at);
CREATE INDEX idx_vault_chunks_document ON vault_chunks(document_id);
CREATE INDEX idx_vault_processing_due ON vault_documents(status, processing_due_at)
  WHERE status IN ('pending', 'processing');
CREATE INDEX idx_renewal_documents_document ON renewal_documents(document_id);
