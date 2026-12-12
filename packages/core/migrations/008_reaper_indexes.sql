-- A job whose lease expired with no attempts left is dead-lettered INSIDE queue_claim, so no application code ever learned about it: the
-- document stayed "processing" forever (and a deletion could be abandoned). Such jobs are now flagged, and the worker settles them.
ALTER TABLE ingestion_jobs ADD COLUMN unsettled boolean NOT NULL DEFAULT false;
CREATE INDEX jobs_unsettled_idx ON ingestion_jobs(created_at) WHERE unsettled;
-- Repair what is already stuck. Settling an ingest job is fenced on generation and status, so it changes nothing already recorded as failed.
UPDATE ingestion_jobs SET unsettled = true WHERE status = 'dead' AND (kind = 'ingest' OR last_error = 'lease expired; attempts exhausted');

CREATE OR REPLACE FUNCTION queue_claim(p_worker text, p_lease_seconds int)
RETURNS TABLE(id uuid, kind text, workspace_id uuid, document_id uuid, version_id uuid, generation int, attempts int, max_attempts int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE j ingestion_jobs%ROWTYPE;
BEGIN
  -- dead-letter exhausted stale jobs first
  UPDATE ingestion_jobs SET status = 'dead', finished_at = now(), unsettled = true, last_error = coalesce(last_error, 'lease expired; attempts exhausted')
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

-- Identifiers only, like queue_claim. A job stays flagged until the worker says it has recorded the outcome, so a crash cannot lose it.
CREATE FUNCTION queue_unsettled()
RETURNS TABLE(id uuid, kind text, workspace_id uuid, document_id uuid, version_id uuid, generation int, attempts int, max_attempts int)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, kind, workspace_id, document_id, version_id, generation, attempts, max_attempts FROM ingestion_jobs
   WHERE unsettled ORDER BY created_at LIMIT 20 $$;
CREATE FUNCTION queue_settle(p_job uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE ingestion_jobs SET unsettled = false WHERE id = p_job $$;
REVOKE EXECUTE ON FUNCTION queue_unsettled(), queue_settle(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION queue_unsettled(), queue_settle(uuid) TO vl_app;

-- Indexes for foreign keys and orderings that otherwise scan: tables of a version, chunk cascades, citation cascades, the conversation list.
CREATE INDEX tables_version_idx ON document_tables(version_id, position);
CREATE INDEX chunks_table_idx ON document_chunks(table_id) WHERE table_id IS NOT NULL;
CREATE INDEX chunks_document_idx ON document_chunks(document_id);
CREATE INDEX citations_version_idx ON message_citations(version_id);
CREATE INDEX conversations_ws_recent_idx ON conversations(workspace_id, updated_at DESC);
