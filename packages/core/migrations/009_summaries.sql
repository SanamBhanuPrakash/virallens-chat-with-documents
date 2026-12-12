-- One verified summary per document version. A summary is derived document text: it is tenant data (RLS), it is only ever read through
-- the document's CURRENT version, and it goes when the version or the document goes.
CREATE TABLE document_summaries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id uuid NOT NULL UNIQUE REFERENCES document_versions(id) ON DELETE CASCADE,
  points jsonb NOT NULL,                 -- [{text,pageStart,pageEnd,excerpt}]
  parts_read int NOT NULL,
  parts_total int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX summaries_document_idx ON document_summaries(document_id);
ALTER TABLE document_summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE document_summaries FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON document_summaries USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON document_summaries TO vl_app;
