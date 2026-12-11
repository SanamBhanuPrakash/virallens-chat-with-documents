# Log (newest last)

- Greenfield build: monorepo, schema/RLS/queue, auth, upload, worker, extraction, retrieval, chat, UI. Defects found by running it are in `docs/AI_MISTAKES_LOG.md`.
- Switched from the extractive mock to real Groq + Gemini; verified model ids against live `/models` endpoints and measured latencies (gemini-3.8-flash 74 s first token, not usable; Groq 0.1 to 0.8 s). Measured Gemini free embedding quota (~100 inputs/min) and added pacing and retry-after handling.
- Evaluation scored 17/21 first, 21/21 after fixing two real bugs. Wrote the index benchmark; raised `ef_search` default after measuring HNSW recall.
- Redesigned the UI around the act of verification (see `docs/DESIGN.md`). Rewrote local git history to remove private working files before any push; verified zero private names or secrets reachable.
- Commands: `pnpm test` (82), `pnpm typecheck`, `pnpm --filter @virallens/web build`, `node scripts/smoke.mjs`, `node scripts/eval.mjs`, `pnpm --filter @virallens/core bench`.
