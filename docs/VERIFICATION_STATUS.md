# Verification status (each line says what was actually run)

| Item | Status | Evidence |
|---|---|---|
| Unit + integration tests | PASS | `pnpm test`: **115** (core 96, web 9, API 10), typecheck and web production build clean. Includes crypto (AES-GCM round trip, AAD binding, tamper, key rotation, RFC 6238 vectors) and an account end-to-end on real Postgres (2FA, recovery codes, replay, password change, export, erasure). Earlier coverage: real-Postgres RLS and pooled-context leakage, queue (SKIP LOCKED, stale lease, backoff, dead-letter), **stale-worker fencing**, delete-during-ingest, **concurrent replacements**, finalize idempotency, same-name race, tampered upload, kill switch, extraction fixtures, answer verification (numbers, paraphrase, regressions), proxy handler, SSE parser at every chunk size, **API boundary** (missing/wrong secret, forged `X-Forwarded-For`, SSE ticket and CORS) |
| Typecheck, production web build | PASS | `pnpm typecheck` 0 errors; `pnpm --filter @virallens/web build` |
| End-to-end smoke with **real Groq + Gemini** | PASS | `node scripts/smoke.mjs` (signup → upload → answer → replace → isolation → delete) |
| Provider fallback | PASS | `fallback.test.ts`: an empty primary stream and a pre-text 429 fall back to Gemini; a mid-stream failure is never completed by another model |
| Citation tag formats | PASS | `【E1】` (gpt-oss) normalised; fabricated tags still rejected |
| R2 browser origin vs CSP | PASS in tests; **R2 itself PENDING DEPLOY** | `r2-origin*.test.ts` read the origin from real presigned URLs: virtual-hosted style is `<bucket>.<account>.r2…` (a different CSP origin), path style is `<account>.r2…`; docs and `render.yaml` now use path style |
| Real-model evaluation | PASS on this set; not accuracy | `docs/RAG_EVALUATION.md`: 21/21 answers, 5/5 refusals, 21/21 citations, 0 stale, 0 cross-user |
| **Real vision OCR** | PASS (one clean page) | scanned image-only PDF → `vision_ocr`, exact text, answered with a citation |
| Two unseen real PDFs (first eval) | PASS on 7+2 questions | Transformer paper, IRS W-9. Table recall gap noted |
| **Independent holdout** (BERT paper, NIST CSF; 19 labels written first) | **12/15 answers, 4/4 refusals, 2/2 table numbers** (run 1, handicapped) | `RAG_EVALUATION.md`. Found 3 real defects (identifier swamping, tiny chunks, column detection), all fixed with regression tests |
| Holdout re-run after the fixes | **BLOCKED** until the Gemini free daily embedding quota resets (~10 h) | both `gemini-embedding-2` and `-001` exhausted; fixes verified by tests and chunk-count measurements only |
| Chunking on real PDFs after the fix | MEASURED | NIST 553 → 93 passages (avg 1,043 chars), BERT 89, Transformer paper 62, W-9 73 |
| Quota handling | PASS | `fallback.test.ts`: a daily-quota 429 fails in <2 s with `provider_quota_exhausted`, a per-minute 429 does not, generation falls back |
| Index benchmark (HNSW, trigram, FTS) | MEASURED | `docs/bench-retrieval.txt`, every figure mirrored in `RAG_EVALUATION.md`. HNSW used in the full-scope ANN query, not in the selective one; trigram/FTS GIN indexes are *applicable* (shown without the RLS predicate) but not selected by the planner at 6,000 rows |
| AI kill switch | PASS | `killswitch.test.ts` (generation, embeddings, OCR) |
| Stream cancellation persists no partial answer | PASS | `apps/api/test/cancel.test.ts`: aborting after the first delta leaves 0 assistant messages, 0 citations, 0 usage events and keeps the question; a control stream persists exactly one verified message |
| Acceptance suite for the six needs (real models) | PARTIAL | `node scripts/eval-suite.mjs`: 19/21 automatic; both misses were correct answers rejected by the patterns. Keyword retrieval only (embedding quota exhausted). Details in RAG_EVALUATION.md |
| Fresh clone, one command, reviewer path (browser) | PASS | new empty folder: `node scripts/start.mjs` → sign up, load samples, ask, open original page, account dialog at 820 px, no sideways scroll at 390 px, no 4xx. Development mode (no AI keys). This walk found three blockers the tests had missed (see AI_MISTAKES_LOG) |
| Envelope encryption, crypto-shredding, ticketed download (live) | PASS | local Postgres + S3: stored object is `VLE1` ciphertext with no plaintext; replayed and wrong-origin download tickets return 401; after delete the object, wrapped key and row are gone |
| Multi-format ingest (live, real Groq answers) | PASS | DOCX, PPTX, XLSX, CSV, HTML, PNG (OCR), source code and the owner's scanned PDF all reached `ready` and answered correctly with verified citations. Embeddings ran in local keyword mode (Gemini daily embedding quota exhausted), so semantic retrieval on these was not exercised |
| Document manager and account security UI (browser) | PASS | select-all/none, content search, 0 axe violations on both dialogs; 2FA setup shows QR + 8 recovery codes, login then demands the code and a recovery code signs in |
| Design lab (10 themes) | PASS | every theme: citation click moves the evidence highlight, no horizontal scroll at 1280 and 390 px. Visual design only; not yet applied to the app |
| Dialogs (version prompt, document details, account) at 1440/820/390 px | PASS | centered, fit the viewport, backdrop, focus moves inside, Esc closes (automated geometry check) |
| Accessibility, automated | PASS on 5 states; **automated only** | axe-core (WCAG 2.0/2.1/2.2 A and AA rules) found real defects, all fixed: low contrast on secondary text and hero labels, a scrollable evidence region that was not keyboard-focusable, invalid ARIA on the command palette; final run: 0 violations on landing, empty workspace, answer + evidence, palette, reduced-motion. axe covers a fraction of WCAG; no manual screen-reader pass |
| Reduced motion | PASS | with `prefers-reduced-motion: reduce`, 0 elements run an animation longer than 50 ms |
| Browser inspection | PARTIAL | Chromium 1440, 820, 390 px; light and dark; auth, library, answer, evidence (page, Lens, text), dialogs, palette, version prompt. No manual screen-reader or keyboard-only pass, no Safari/Firefox (automated axe results are in the row above) |
| Secret and privacy scan | PASS | no secrets or private names in any reachable commit; `.env`, keys file, third-party PDFs and private prompts are git-ignored |
| scrypt parameters and resource control | PASS locally | N=2^15, r=8, p=3; one isolated hash measured at **161 ms** (Node v24.18.0, Windows 11, i5-13420H); legacy hashes (N=2^14, N=2^17) still verify; bounded semaphore (max 1 when the worker is embedded), queue cap, 503 when saturated, tested. Memory on a real 512 MiB container not measured |
| Worker SIGTERM / redeploy during ingest | NOT TESTED | lease recovery tested at DB level only |
| HNSW on real embeddings at scale | NOT TESTED | benchmark used random vectors |
| Managed Postgres (Render) role bootstrap, R2 CORS/presign, Vercel build, SSE through Render, `trust proxy` hop | **PENDING DEPLOY** | nothing deployed; checklist in `docs/DEPLOYMENT.md` |
| Human-graded answer quality, messy scans, large documents | NOT TESTED | |
| Independent review by another engineer | NOT DONE | self-review plus six external review notes, which were checked rather than followed |
