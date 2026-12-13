# ViralLens: working agreement for AI assistants

Product: private "chat with your documents". A wrong answer is worse than no answer; every answer must be traceable to a page.

## Architecture (do not casually change)
- `apps/web` Next.js (Vercel). **Never queries Postgres.** Same-origin JSON proxy at `/api/v1/*` (allowlist in `src/lib/proxyRoutes.ts`). File bytes and the SSE stream never pass through it. File storage is S3 by default; `STORAGE_DRIVER=database` keeps sealed objects in Postgres, and the browser then PUTs to the API with a signed one-key token.
- `apps/api` Express (Render). Owns authz, upload signing/finalize, retrieval, chat, deletion. JSON routes require `X-Proxy-Secret`; the SSE route `/v1/chat/stream` is authenticated only by a single-use 30 s ticket in the `Authorization` header.
- `apps/worker` independent TS process: ingestion + purge via a Postgres queue (`FOR UPDATE SKIP LOCKED`, leases, backoff). `ENABLE_EMBEDDED_WORKER=true` runs the same loop inside the API for single-service deploys.
- `packages/core` all server logic. `packages/shared` Zod contracts (the web transpiles it: `transpilePackages: ["@virallens/shared"]`).

## Invariants
1. Tenant tables are touched **only** through `withTenantTx(workspaceId, fn)` (one connection, `set_config(..., true)`). RLS is `ENABLE`+`FORCE` on every tenant table. `users`/`sessions`/`stream_tickets` are control-plane. `ingestion_jobs` is reachable only via `SECURITY DEFINER` queue functions.
2. Uploads: intent → direct PUT → finalize. Finalize re-hashes, sniffs magic bytes, **copies to an immutable key**; the worker reads only that key.
3. Retrieval eligibility = `documents.current_version_id = version.id AND deleted_at IS NULL AND status IN (ready, ready_with_warnings)`. Version cutover happens in finalize, not at intent time. Fence with `documents.generation`.
4. An answer is persisted only after `analyzeAnswer` (provenance + number/lexical grounding) and a locked live re-check of every cited document. Fabricated `[E#]` ⇒ the whole answer is withheld.
5. Deletion = tombstone transaction (access revoked) → purge job (objects, chunks, redact answers that cited it) → audit.
6. No secrets in the repo. Never log document text, prompts, cookies, tickets or presigned URLs.

## AI providers
Generation: Groq (`openai/gpt-oss-120b`) with Gemini `gemini-3.5-flash-lite` as fallback; embeddings: `gemini-embedding-2` (768-d, normalised); OCR: Gemini. Model ids come from each provider's live /models endpoint, never from memory. Retrieval only compares vectors from the active embedding model. Keys live in .env / provider dashboards only; never in the web app.

## Commands
`docker compose up -d` · `node scripts/start.mjs` (everything) · `pnpm install` · `pnpm run setup` · `pnpm dev` · `pnpm test` · `pnpm reindex` · `node scripts/smoke.mjs` · `node scripts/eval.mjs`
