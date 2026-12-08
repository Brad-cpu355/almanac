CREATE TABLE IF NOT EXISTS vault_documents (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 category TEXT NOT NULL DEFAULT 'Other' CHECK(category IN ('Renovation & House','Kids & School','Car','Dog','Insurance & Finance','Other')),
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
 processing_error TEXT
);
CREATE TABLE IF NOT EXISTS vault_chunks (
 chunk_id TEXT PRIMARY KEY,
 document_id TEXT NOT NULL REFERENCES vault_documents(id) ON DELETE CASCADE,
 chunk_text TEXT NOT NULL,
 chunk_index INTEGER NOT NULL,
 page_number INTEGER,
 UNIQUE(document_id,chunk_index)
);
CREATE INDEX IF NOT EXISTS idx_vault_category ON vault_documents(category);
CREATE INDEX IF NOT EXISTS idx_vault_created ON vault_documents(created_at);
CREATE INDEX IF NOT EXISTS idx_vault_chunks_document ON vault_chunks(document_id);
