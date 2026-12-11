-- 'new' (separate document) is an explicit user choice; 'auto' intents are re-checked at finalize under the name lock.
ALTER TABLE document_versions ADD COLUMN allow_duplicate boolean NOT NULL DEFAULT false;
