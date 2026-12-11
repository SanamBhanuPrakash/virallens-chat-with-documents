# Verification status (each line says what was actually run)

| Item | Status | Evidence |
|---|---|---|
| Unit + integration tests | PASS | `pnpm test`: **58** (core 44, web 9, API 5): real-Postgres RLS and pooled-context leakage, queue (SKIP LOCKED, stale lease, backoff, dead-letter), **stale-worker fencing**, delete-during-ingest, **concurrent replacements**, finalize idempotency, same-name race, tampered upload, kill switch, extraction fixtures, answer verification (numbers, paraphrase, regressions), proxy handler, SSE parser at every chunk size, **API boundary** (missing/wrong secret, forged `X-Forwarded-For`, SSE ticket and CORS) |
| Typecheck, production web build | PASS | `pnpm typecheck` 0 errors; `pnpm --filter @virallens/web build` |
| End-to-end smoke with **real Groq + Gemini** | PASS | `node scripts/smoke.mjs` (signup → upload → answer → replace → isolation → delete) |
| Real-model evaluation | PASS on this set; not accuracy | `docs/RAG_EVALUATION.md`: 21/21 answers, 5/5 refusals, 21/21 citations, 0 stale, 0 cross-user |
| **Real vision OCR** | PASS (one clean page) | scanned image-only PDF → `vision_ocr`, exact text, answered with a citation |
| Two unseen real PDFs | PASS on 7+2 questions | Transformer paper, IRS W-9. Table recall gap noted |
| Index benchmark (HNSW, trigram, FTS) | MEASURED | `docs/bench-retrieval.txt`; HNSW recall is low at small `ef_search` (see eval doc) |
| AI kill switch | PASS | `killswitch.test.ts` (generation, embeddings, OCR) |
| Stream cancellation persists no partial answer | PARTIAL | by construction (return before persistence when aborted); no automated test |
| Browser inspection | PARTIAL | Chromium 1440, 820, 390 px; light and dark; auth, library, answer, evidence (page, Lens, text), dialogs, palette, version prompt. No axe/WCAG audit, no screen-reader or keyboard-only pass, no Safari/Firefox |
| Secret and privacy scan | PASS | no secrets or private names in any reachable commit; `.env`, keys file, third-party PDFs and private prompts are git-ignored |
| scrypt parameters | PASS (by config) | N=2^17, r=8, p=1; hash timing not benchmarked |
| Worker SIGTERM / redeploy during ingest | NOT TESTED | lease recovery tested at DB level only |
| HNSW on real embeddings at scale | NOT TESTED | benchmark used random vectors |
| Managed Postgres (Render) role bootstrap, R2 CORS/presign, Vercel build, SSE through Render, `trust proxy` hop | **PENDING DEPLOY** | nothing deployed; checklist in `docs/DEPLOYMENT.md` |
| Human-graded answer quality, messy scans, large documents | NOT TESTED | |
| Independent review by another engineer | NOT DONE | self-review plus six external review notes, which were checked rather than followed |
