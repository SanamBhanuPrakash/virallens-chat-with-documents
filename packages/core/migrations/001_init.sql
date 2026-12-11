-- ViralLens schema v1. Forward-only. Run by the OWNER role via `pnpm migrate`.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Least-privilege application role: not superuser, NOBYPASSRLS, not table owner.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vl_app') THEN
    BEGIN
      CREATE ROLE vl_app LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE EXCEPTION 'Role vl_app does not exist and this migration user cannot create it. On managed Postgres run once as an admin: CREATE ROLE vl_app LOGIN PASSWORD ''<strong password>'' NOSUPERUSER NOBYPASSRLS; then re-run migrations (see docs/DEPLOYMENT.md).';
    END;
  END IF;
END $$;

-- Tenant helper: transaction-local GUC set by withTenantTx().
CREATE OR REPLACE FUNCTION app_workspace_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.current_workspace_id', true), '')::uuid $$;

-- ───────── Identity / control plane (NOT tenant-RLS; narrow auth repositories only) ─────────
CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  max_docs int NOT NULL DEFAULT 50,
  max_storage_bytes bigint NOT NULL DEFAULT 524288000
);
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL UNIQUE REFERENCES workspaces(id),
  email text NOT NULL,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_lower CHECK (email = lower(email))
);
CREATE UNIQUE INDEX users_email_uq ON users(email);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  user_agent text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE stream_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash bytea NOT NULL UNIQUE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  origin text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);

-- ───────── Tenant tables ─────────
CREATE TABLE collections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  collection_id uuid REFERENCES collections(id) ON DELETE SET NULL,
  display_name text NOT NULL,
  name_key text NOT NULL,                 -- NFC + lowercase comparison key, never used as an object key
  current_version_id uuid,                -- set at finalize; retrieval eligibility pivots on this
  generation int NOT NULL DEFAULT 0,      -- monotonic fencing token
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading','processing','ready','ready_with_warnings','failed','deleting')),
  deleted_at timestamptz,                 -- tombstone: after commit nothing may read this document
  purge_state text CHECK (purge_state IN ('pending','in_progress','complete','failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, id)
);
CREATE INDEX documents_ws_idx ON documents(workspace_id, deleted_at);
CREATE INDEX documents_namekey_idx ON documents(workspace_id, name_key) WHERE deleted_at IS NULL;
CREATE TABLE document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_no int NOT NULL,
  generation int,                         -- assigned at finalize
  status text NOT NULL DEFAULT 'uploading'
    CHECK (status IN ('uploading','stored','processing','ready','ready_with_warnings','failed','rejected','superseded','expired')),
  staging_key text NOT NULL,              -- client-writable; never read by the worker
  object_key text,                        -- server-owned immutable copy, written at finalize
  original_filename text NOT NULL,
  mime text,
  expected_size bigint NOT NULL,
  expected_sha256 text NOT NULL,          -- hex
  size_bytes bigint,
  sha256 text,
  page_count int,
  error_code text,
  error_message text,
  diagnostics jsonb NOT NULL DEFAULT '{}',
  intent_expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  finalized_at timestamptz,
  ready_at timestamptz,
  UNIQUE (document_id, version_no)
);
CREATE INDEX document_versions_doc_idx ON document_versions(document_id);
ALTER TABLE documents ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES document_versions(id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE document_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  page_no int NOT NULL,
  mode text NOT NULL CHECK (mode IN ('digital','vision_ocr','unreadable')),
  text text NOT NULL DEFAULT '',
  width real, height real,
  lines jsonb NOT NULL DEFAULT '[]',      -- [{t,x,y,w,h}] in PDF user space, for highlight geometry
  flags jsonb NOT NULL DEFAULT '{}',      -- hidden_text, offpage_text, columns, notes
  error_code text,
  UNIQUE (version_id, page_no)
);
CREATE TABLE document_tables (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  page_start int NOT NULL, page_end int NOT NULL,
  caption text,
  header jsonb NOT NULL, rows jsonb NOT NULL,
  bbox jsonb, confidence real,
  position int NOT NULL DEFAULT 0
);
CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  ord int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('text','table')),
  page_start int NOT NULL, page_end int NOT NULL,
  section text,
  content text NOT NULL,
  table_id uuid REFERENCES document_tables(id) ON DELETE CASCADE,
  bbox jsonb,                             -- [{page,x,y,w,h}]
  embedding vector(768),
  embedding_model text,
  content_tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', content)) STORED
);
CREATE INDEX chunks_version_idx ON document_chunks(version_id, ord);
CREATE INDEX chunks_ws_idx ON document_chunks(workspace_id);
CREATE INDEX chunks_tsv_idx ON document_chunks USING gin (content_tsv);
CREATE INDEX chunks_trgm_idx ON document_chunks USING gin (content gin_trgm_ops);
CREATE INDEX chunks_hnsw_idx ON document_chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  title text NOT NULL DEFAULT 'New conversation',
  scope jsonb NOT NULL DEFAULT '{"type":"all"}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  outcome text CHECK (outcome IN ('supported','partial','conflicting','insufficient','revoked','error')),
  snapshot jsonb,                         -- [{eid,chunk_id,version_id}] exact retrieval snapshot
  redacted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conv_idx ON messages(conversation_id, created_at);
CREATE TABLE message_citations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  eid text NOT NULL,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  chunk_id uuid,                          -- not an FK: chunk may be purged; excerpt is purged with the document
  page_start int NOT NULL, page_end int NOT NULL,
  doc_name text NOT NULL, version_no int NOT NULL,
  excerpt text NOT NULL,
  bbox jsonb
);
CREATE INDEX citations_msg_idx ON message_citations(message_id);
CREATE INDEX citations_doc_idx ON message_citations(document_id);
CREATE TABLE answer_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  rating smallint NOT NULL CHECK (rating IN (-1, 1)),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id)
);
CREATE TABLE usage_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  kind text NOT NULL,                     -- chat | embed | ocr_page | upload
  units int NOT NULL DEFAULT 1,
  meta jsonb NOT NULL DEFAULT '{}',      -- never document content
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_ws_idx ON usage_events(workspace_id, created_at);
CREATE TABLE audit_events (
  id bigserial PRIMARY KEY,
  workspace_id uuid NOT NULL REFERENCES workspaces(id),
  kind text NOT NULL,
  meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────── Queue (no tenant RLS; app role has NO direct table access) ─────────
CREATE TABLE ingestion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('ingest','purge')),
  workspace_id uuid NOT NULL,
  document_id uuid NOT NULL,
  version_id uuid,
  generation int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed','dead')),
  attempts int NOT NULL DEFAULT 0,
  max_attempts int NOT NULL DEFAULT 4,
  run_after timestamptz NOT NULL DEFAULT now(),
  lease_expires_at timestamptz,
  leased_by text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX jobs_claim_idx ON ingestion_jobs(status, run_after);

CREATE FUNCTION queue_enqueue(p_kind text, p_ws uuid, p_doc uuid, p_ver uuid, p_gen int)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO ingestion_jobs(kind, workspace_id, document_id, version_id, generation)
  VALUES (p_kind, p_ws, p_doc, p_ver, p_gen) RETURNING id $$;

-- Claims one job; returns only identifiers (no document content). Stale leases are recovered.
CREATE FUNCTION queue_claim(p_worker text, p_lease_seconds int)
RETURNS TABLE(id uuid, kind text, workspace_id uuid, document_id uuid, version_id uuid, generation int, attempts int, max_attempts int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE j ingestion_jobs%ROWTYPE;
BEGIN
  -- dead-letter exhausted stale jobs first
  UPDATE ingestion_jobs SET status = 'dead', finished_at = now(), last_error = coalesce(last_error, 'lease expired; attempts exhausted')
   WHERE status = 'running' AND lease_expires_at < now() AND ingestion_jobs.attempts >= ingestion_jobs.max_attempts;
  SELECT * INTO j FROM ingestion_jobs q
   WHERE (q.status = 'queued' AND q.run_after <= now())
      OR (q.status = 'running' AND q.lease_expires_at < now() AND q.attempts < q.max_attempts)
   ORDER BY q.run_after, q.created_at LIMIT 1 FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN RETURN; END IF;
  UPDATE ingestion_jobs SET status = 'running', attempts = ingestion_jobs.attempts + 1, leased_by = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds)
   WHERE ingestion_jobs.id = j.id;
  RETURN QUERY SELECT j.id, j.kind, j.workspace_id, j.document_id, j.version_id, j.generation, j.attempts + 1, j.max_attempts;
END $$;

CREATE FUNCTION queue_heartbeat(p_job uuid, p_worker text, p_lease_seconds int) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE ingestion_jobs SET lease_expires_at = now() + make_interval(secs => p_lease_seconds)
             WHERE id = p_job AND leased_by = p_worker AND status = 'running' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u) $$;

CREATE FUNCTION queue_complete(p_job uuid, p_worker text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE ingestion_jobs SET status = 'done', finished_at = now(), lease_expires_at = NULL
   WHERE id = p_job AND leased_by = p_worker $$;

-- Retry with exponential backoff + jitter, or dead-letter when attempts are exhausted / error is permanent.
CREATE FUNCTION queue_fail(p_job uuid, p_worker text, p_error text, p_permanent boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE j ingestion_jobs%ROWTYPE; backoff int;
BEGIN
  SELECT * INTO j FROM ingestion_jobs WHERE id = p_job AND leased_by = p_worker FOR UPDATE;
  IF NOT FOUND THEN RETURN 'lost'; END IF;
  IF p_permanent OR j.attempts >= j.max_attempts THEN
    UPDATE ingestion_jobs SET status = CASE WHEN p_permanent THEN 'failed' ELSE 'dead' END, finished_at = now(),
           last_error = left(p_error, 500), lease_expires_at = NULL WHERE id = p_job;
    RETURN 'dead';
  END IF;
  backoff := (power(2, j.attempts) * 5)::int + floor(random() * 5)::int;
  UPDATE ingestion_jobs SET status = 'queued', run_after = now() + make_interval(secs => backoff),
         last_error = left(p_error, 500), lease_expires_at = NULL, leased_by = NULL WHERE id = p_job;
  RETURN 'retry';
END $$;

CREATE FUNCTION queue_depth() RETURNS TABLE(status text, n bigint)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT status, count(*) FROM ingestion_jobs GROUP BY status $$;

-- ───────── Atomic rate limiter (shared across API instances) ─────────
CREATE FUNCTION rate_hit(p_key text, p_window_seconds int) RETURNS int
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO rate_limits(key, window_start, count)
  VALUES (p_key, to_timestamp(floor(extract(epoch FROM now()) / p_window_seconds) * p_window_seconds), 1)
  ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limits.count + 1
  RETURNING count $$;

-- ───────── RLS: ENABLE + FORCE on every tenant table ─────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['collections','documents','document_versions','document_pages','document_tables',
    'document_chunks','conversations','messages','message_citations','answer_feedback','usage_events','audit_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (workspace_id = app_workspace_id()) WITH CHECK (workspace_id = app_workspace_id())', t);
  END LOOP;
END $$;

-- ───────── Grants for the application role ─────────
GRANT USAGE ON SCHEMA public TO vl_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  collections, documents, document_versions, document_pages, document_tables, document_chunks,
  conversations, messages, message_citations, answer_feedback, usage_events, audit_events TO vl_app;
GRANT USAGE ON SEQUENCE usage_events_id_seq, audit_events_id_seq TO vl_app;
GRANT SELECT, INSERT ON workspaces TO vl_app;
GRANT SELECT, INSERT, UPDATE ON users TO vl_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, stream_tickets TO vl_app;
GRANT EXECUTE ON FUNCTION app_workspace_id(), queue_enqueue(text,uuid,uuid,uuid,int), queue_claim(text,int),
  queue_heartbeat(uuid,text,int), queue_complete(uuid,text), queue_fail(uuid,text,text,boolean), queue_depth(),
  rate_hit(text,int) TO vl_app;
REVOKE ALL ON ingestion_jobs, rate_limits FROM vl_app;
REVOKE EXECUTE ON FUNCTION queue_enqueue(text,uuid,uuid,uuid,int), queue_claim(text,int), queue_heartbeat(uuid,text,int),
  queue_complete(uuid,text), queue_fail(uuid,text,text,boolean), queue_depth(), rate_hit(text,int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION queue_enqueue(text,uuid,uuid,uuid,int), queue_claim(text,int), queue_heartbeat(uuid,text,int),
  queue_complete(uuid,text), queue_fail(uuid,text,text,boolean), queue_depth(), rate_hit(text,int) TO vl_app;
