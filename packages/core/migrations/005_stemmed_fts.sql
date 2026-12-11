-- Stemmed English full-text (so "terminate" finds "termination") alongside the existing language-neutral index.
ALTER TABLE document_chunks ADD COLUMN content_tsv_en tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED;
CREATE INDEX chunks_tsv_en_idx ON document_chunks USING gin (content_tsv_en);
