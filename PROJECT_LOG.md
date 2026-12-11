# Log (newest last)

- **Session 1.** Read the assignment PDF, overrides, `11.txt`, `10.txt`, V2 charter §5–24. Folder had only prompts (no code). Scaffolded pnpm monorepo. Findings: MinIO images withdrawn → RustFS; host port 5433 taken → Postgres on 54329; S3 region `auto` rejected locally → `us-east-1`.
- Built schema/RLS/queue (001), readiness grant (002), citation highlight (003). Core, API, worker, then UI. Defects found by running (see `docs/AI_MISTAKES_LOG.md`): column/table confusion, hidden text indexed, hoisted checksum, SSE CRLF split, pdf.js bundling, readiness grant, my own rate limiter invalidating an eval run.
- Commands that matter: `pnpm test` → core 28 / web 9 pass; `node scripts/smoke.mjs` → all PASS (mock LLM); `node scripts/eval.mjs` → see `docs/RAG_EVALUATION.md`; `pnpm --filter @virallens/web build` OK.
- Decisions: Postgres-only; heuristic claim-support; tickets in header; fixed 768-d vectors; dev mode labelled in UI.
