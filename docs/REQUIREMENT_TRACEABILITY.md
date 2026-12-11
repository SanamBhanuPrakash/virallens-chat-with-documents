# Requirement traceability

| Requirement | Where | Evidence | Status |
|---|---|---|---|
| Sign up, private accounts | `core/auth.ts`, RLS migration | smoke, `db.test.ts` | PASS (local) |
| Upload own docs, chat (RAG, built from scratch) | `documents.ts`, `ingest.ts`, `rag/*` | smoke | PASS with mock LLM; real LLM NOT TESTED |
| "Need to see where each answer came from" | citations + page highlight | smoke, screenshots | PASS |
| "Wrong answer worse than none" | `verify.ts`, abstain/revoke | `verify.test.ts`, smoke | PASS (heuristic; semantic support unmeasured) |
| "Documents are private" | FORCE RLS, ticket/proxy design | `db.test.ts`, smoke cross-user | PASS (local) |
| "Newer version, not old answers" | finalize cutover, generation fence | smoke v2 test, eval 0/9 stale | PASS; concurrent stale-worker race NOT TESTED (fence implemented) |
| "Long PDFs full of tables" | pdf.js geometry, table merge | `extract.test.ts` | PASS on fixtures; unseen real PDFs NOT TESTED |
| "Written by others / unknown content" | hidden-text handling, evidence delimiting, no tools | `extract.test.ts`, smoke hostile | PARTIAL (white text flagged only) |
| "Delete means gone" | tombstone + purge + answer redaction | smoke | PASS locally; provider/backup retention documented |
| Override 1 proxy + direct upload | `route.ts`, `storage.ts` | `proxy.test.ts`, smoke | PASS locally; R2 CORS NOT TESTED |
| Override 2 SSE ticket | `auth.ts`, `main.ts`, `sse.ts` | smoke, `sse.test.ts` | PASS locally; through Render NOT TESTED |
| Override 3 TS extraction + bounded OCR | `pdf.ts`, `ingest.ts` | fixtures | PASS digital; vision OCR NOT TESTED (no key) |
| Override 4 same-name UX | `CollisionDialog`, `createUploadIntent` | smoke (collision, stale gen) | PASS API; UI dialog inspected manually only |
| Override 5 RLS + pgvector gate | `001_init.sql`, `retrieve.ts` | `db.test.ts` | PASS; HNSW >5k NOT TESTED |
| Override 6 rate limiting | `rateHit`, proxy IP | code, partial smoke | PARTIAL: `trust proxy` hop NOT VERIFIED on Render; no spoofing test |
| README, AI setup, mistake log | `README.md`, `CLAUDE.md`, `docs/AI_MISTAKES_LOG.md` | files | DONE |
| Demo video | n/a | n/a | NOT DONE |
