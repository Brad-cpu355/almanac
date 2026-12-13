CREATE TABLE renewal_documents (
 renewal_id TEXT NOT NULL REFERENCES renewals(id) ON DELETE CASCADE,
 document_id TEXT NOT NULL REFERENCES vault_documents(id) ON DELETE CASCADE,
 linked_at TEXT NOT NULL,
 PRIMARY KEY (renewal_id, document_id)
);
CREATE INDEX idx_renewal_documents_document ON renewal_documents(document_id);
