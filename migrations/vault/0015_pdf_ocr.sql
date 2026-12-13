-- Preserve page order across queue retries without changing the original file.
ALTER TABLE vault_documents ADD COLUMN pdf_ocr_pages TEXT;
