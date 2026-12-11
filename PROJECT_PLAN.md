# Plan and status

| Milestone | Status |
|---|---|
| Schema, FORCE RLS, queue functions, migrations 001–004 | done |
| Auth (scrypt N=2^17), direct upload → finalize, worker, PDF/TXT/MD extraction, OCR, tables, chunking | done |
| Hybrid retrieval, condenser, SSE tickets, streamed draft, verified citations, repair pass | done, verified with real Groq + Gemini |
| Versions, fencing, deletion and purge | done, tested incl. races |
| UI: landing, library with real thumbnails and progress, chat, evidence desk with Lens, palette, dialogs, themes, toasts, cold-start banner, tablet layout | done |
| Real-model evaluation, independent holdout (re-run pending quota), index benchmark, 82 tests | done |
| Public-repo privacy scrub (history rewritten locally, nothing pushed) | done |
| **Deploy** (GitHub, R2, Render, Vercel) | **pending: needs accounts and your go-ahead** |
| Demo video | pending (script ready) |
| Next features: deterministic table arithmetic with cell citations, version diff and rollback, account export/deletion, email verification, reranking, accessibility audit | not started |
