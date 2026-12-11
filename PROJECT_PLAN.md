# Plan and status

| # | Milestone | Status |
|---|---|---|
| 1 | Monorepo, compose, schema + FORCE RLS, queue fns | done |
| 2 | Auth, presigned upload → finalize (immutable copy), worker, PDF/TXT/MD extraction, tables, chunking | done |
| 3 | Hybrid retrieval (dense/FTS/trigram, RRF, doc cap), condenser, SSE tickets, streamed draft, verified citations | done (verified with mock LLM only) |
| 4 | Versions (replace prompt + button, fencing), deletion + purge | done |
| 5 | UI: auth, library, uploads, collision dialog, chat, evidence page highlight, diagnostics, tables, versions, settings, usage | done (desktop + mobile inspected; tablet not) |
| 6 | Tests: unit, real-Postgres RLS/queue, extraction fixtures, proxy, SSE; smoke + eval scripts | done (37 tests) |
| 7 | **Real provider run** (answers, embeddings, OCR) | **blocked: needs an API key** |
| 8 | **Deploy**: GitHub push, Vercel (web), Render (api+worker+Postgres), R2/S3 | **blocked: needs accounts/credentials + owner go-ahead** |
| 9 | Demo video | not started (needs deployed or local real-provider run) |
| 10 | P1: deterministic table math, collections UI (create/scope), version diff/rollback, export, email verification | not started |

Next exact steps: (a) set `GEMINI_API_KEY` or `OPENAI_API_KEY`, rerun `scripts/smoke.mjs` + `scripts/eval.mjs`, upload a scanned PDF to exercise OCR; (b) create the GitHub repo and push; (c) provision Render Postgres/API/worker (see `render.yaml`) and a bucket; (d) Vercel project for `apps/web` with `API_ORIGIN`, `PROXY_SECRET`, `APP_ORIGIN`, `NEXT_PUBLIC_API_DIRECT_ORIGIN`, `NEXT_PUBLIC_S3_ORIGIN`; (e) verify Render ingress hop count, bucket CORS, SSE through the deployed path.
