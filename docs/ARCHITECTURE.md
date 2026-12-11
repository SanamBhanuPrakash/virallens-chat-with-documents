# Architecture

Modular monolith, three executables, one shared core. `apps/web` (Next.js, Vercel) never touches the database. `apps/api` (Express, Render web service) owns authorization and the document lifecycle. `apps/worker` (Render background worker) runs ingestion and purge. `packages/core` holds all server logic; `packages/shared` holds Zod contracts the web consumes (`transpilePackages: ["@virallens/shared"]`).

## Data model (migrations 001–003)
`workspaces` (1:1 with `users`, created atomically at signup) · `users`, `sessions`, `stream_tickets`, `rate_limits` (control plane, no tenant RLS) · tenant tables with `workspace_id` and FORCE RLS: `documents` (logical doc, `generation` fence, `current_version_id`, tombstone), `document_versions` (immutable, staging key vs immutable `object_key`, checksum, diagnostics), `document_pages` (per-page mode, text, line geometry, flags), `document_tables`, `document_chunks` (text/table, bbox, `vector(768)`, generated `tsvector`, GIN trigram), `collections`, `conversations`, `messages` (+ exact retrieval `snapshot`), `message_citations` (trusted excerpt, bbox, highlighted lines), `answer_feedback`, `usage_events`, `audit_events` · `ingestion_jobs` (queue; reachable only through `SECURITY DEFINER` functions `queue_enqueue/claim/heartbeat/complete/fail`).

## Key flows
- **Tenant access:** `withTenantTx(workspaceId, fn)`: one pooled connection, `BEGIN`, `set_config('app.current_workspace_id', $1, true)`, work, `COMMIT`. The id comes from the server-side session, never the browser.
- **Version cutover (`finalizeVersion`):** verify bytes → copy to immutable key → in one transaction lock the document, mark the previous version `superseded`, allocate `generation+1`, set `current_version_id`, enqueue. The worker publishes only if `documents.generation` still equals the job's generation, otherwise it exits as `stale`.
- **Chat:** ticket (30 s, hashed, bound to session/conversation/origin, consumed atomically) → direct SSE → condense → embed → retrieve (snapshot) → stream draft → `analyzeAnswer` → final transaction with `FOR SHARE` locks in id order → persist message + citations → `citations_verified`.
- **Queue:** `FOR UPDATE SKIP LOCKED`, 60 s lease refreshed by heartbeat, exponential backoff with jitter, 4 attempts, `dead` state, stale-lease recovery; on SIGTERM the worker stops claiming and finishes/abandons the current lease.

## ADRs (short)
1. *Postgres-only* over Redis/vector DB: one store to secure; revisit when chunks ≫ millions.
2. *RustFS locally*, S3/R2 in production: MinIO's community images were withdrawn; the storage adapter uses only the S3 API.
3. *Fixed 768-d vectors* (`dimensions`/`outputDimensionality` on OpenAI/Gemini; hashed for dev): one column, one model per index.
4. *Exact kNN below 5,000 eligible chunks* via a MATERIALIZED CTE (HNSW can under-return with selective filters); HNSW above that with `hnsw.iterative_scan` only after `pgvector >= 0.8.0` is confirmed numerically.
5. *pdf.js legacy build in Node; static unbundled asset in the browser* (webpack mangles the bundle).
6. *Heuristic claim support* (numbers + lexical coverage) rather than an LLM judge: cheap, deterministic, and honestly labelled as not proving entailment.
