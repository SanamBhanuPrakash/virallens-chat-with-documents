# Requirement traceability

| Requirement (assignment) | Where | Evidence | Status |
|---|---|---|---|
| Sign up, upload own documents, chat, RAG built from scratch | `core/auth.ts`, `documents.ts`, `ingest.ts`, `rag/*` | smoke, eval | PASS (local, real providers) |
| "I need to see where each answer came from" | citations, page highlight, Lens | eval 21/21, screenshots | PASS |
| "A wrong answer is worse than no answer" | `verify.ts`, refusal, repair-then-withhold | `verify.test.ts`, eval 5/5 refusals | PASS (provenance + grounding; semantic support unproven) |
| "My documents are private" | FORCE RLS, ticketed SSE, proxy | `db.test.ts`, `boundary.test.ts`, eval cross-user 0 | PASS (local) |
| "Newer version, not old answers" | finalize cutover, generation fence | `concurrency.test.ts`, eval stale 0/2 | PASS |
| "Long PDFs full of tables" | pdf.js geometry, table gate, merge | `extract.test.ts`, two real PDFs | PASS on fixtures; PARTIAL on real tables (recall gap) |
| "Written by others / unknown content" | hidden-text handling, evidence delimiting, no tools | `extract.test.ts`, eval injection cases | PARTIAL (white text flagged only) |
| "When I delete something, it's gone" | tombstone, purge, answer redaction | smoke, thumbnails purged with the object | PASS locally; provider/backup retention documented |
| Direct upload, proxy, SSE ticket, extraction, OCR, RLS, rate limiting (production overrides) | `storage.ts`, `route.ts`, `auth.ts`, `pdf.ts`, `001_init.sql` | tests above | PASS locally; PENDING DEPLOY for R2 CORS, Render hop count, SSE through Render |
| Same-name version UX | `CollisionDialog`, `createUploadIntent`, finalize guard | smoke, `concurrency.test.ts`, screenshot | PASS |
| Deployed URL or one command | `node scripts/start.mjs` (`start.bat`) | run locally | one command PASS; deployed URL PASS (https://virallens-lilac.vercel.app) |
| README, AI setup, one AI mistake | `README.md`, `CLAUDE.md`, `docs/AI_MISTAKES_LOG.md` | files | DONE |
| Demo video | `docs/DEMO_SCRIPT.md` | script only | NOT RECORDED |
