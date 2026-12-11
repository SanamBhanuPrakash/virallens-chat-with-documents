# Verification status (each line says what was actually run)

| Item | Status | Evidence |
|---|---|---|
| Unit + integration tests | PASS | `pnpm test`: core 28 (verification, retrieval helpers, extraction fixtures, real-Postgres RLS + queue), web 9 (SSE parser at every chunk size, proxy handler) |
| End-to-end smoke (signup→upload→answer→replace→isolation→delete) | PASS with `LLM_PROVIDER=mock`, `EMBEDDING_PROVIDER=local` | `node scripts/smoke.mjs` |
| Retrieval eval | PASS on a tiny synthetic corpus; not accuracy | `docs/RAG_EVALUATION.md` |
| Production web build | PASS | `pnpm --filter @virallens/web build` |
| Browser inspection | PARTIAL | Chromium at 1440×900 and 390×844 (screenshots reviewed: auth, library, answer + page highlight, mobile). Tablet, dark mode, keyboard-only and screen-reader passes NOT done. No axe/WCAG audit. |
| Secret scan | PASS | regex scan of tracked files + `.env*` tracked check |
| Real LLM / embeddings answers | NOT TESTED | no API key available |
| Vision OCR | NOT TESTED | needs provider key; scanned page correctly marked as OCR candidate and, without a provider, `unreadable` with a code |
| Worker SIGTERM / redeploy during ingest | NOT TESTED | lease recovery tested at DB level only |
| Concurrent same-name upload races, stale v1 worker | NOT TESTED | fences implemented (advisory lock, generation CAS) |
| HNSW above 5,000 chunks, `pg_trgm` index use (`EXPLAIN`) | NOT TESTED | |
| Render `trust proxy` hop, direct-API bypass in prod, R2 CORS/presign | NOT TESTED | not deployed |
| Deployment (GitHub, Vercel, Render) | NOT DONE | config prepared: `render.yaml`, CI workflow |
| Independent multi-angle review | NOT DONE | self-review only |
