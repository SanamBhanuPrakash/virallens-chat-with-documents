# Security and data lifecycle

| Area | Control | Evidence |
|---|---|---|
| Tenant isolation | `ENABLE`+`FORCE` RLS with `USING` and `WITH CHECK` on 12 tenant tables; app role is non-superuser, `NOBYPASSRLS`, owns nothing; queue reachable only via definer functions | `packages/core/test/db.test.ts` (real Postgres, real role), `scripts/smoke.mjs` cross-user checks |
| Context leakage | transaction-local GUC; bare pooled query after a tenant tx sees 0 rows | `db.test.ts` |
| AuthN | scrypt **N=2^15, r=8, p=3** (OWASP Password Storage Cheat Sheet equivalent minimum, ≈32 MiB per hash), parameters stored with every hash, opaque 256-bit session token (hash stored), HttpOnly SameSite=Lax host-only cookie, constant-time dummy hash on unknown email, per-IP+email and per-IP limits | smoke, code |
| CSRF | proxy requires exact `Origin` on mutating calls + SameSite=Lax + JSON-only bodies | `apps/web/test/proxy.test.ts` |
| Proxy | path/method allowlist, only the session cookie forwarded, internal headers overwritten, `Cache-Control: no-store`, every `Set-Cookie` forwarded separately | `proxy.test.ts` |
| Upload | signed checksum/length/type, finalize re-hash + magic bytes + immutable copy, short TTL, size/page/quota caps | `smoke.mjs`; presigned header bug caught & fixed |
| SSE | ticket in header only, single use, 30 s, origin- and conversation-bound, exact-origin CORS | `smoke.mjs` (replay and wrong-origin rejected) |
| Prompt injection | document text is data in delimited evidence; no tools; output can only cite server-issued ids; fabricated ids withhold the answer; hidden text excluded/flagged | `verify.test.ts`, `extract.test.ts` |
| XSS | React escaping only; no raw HTML, no `dangerouslySetInnerHTML`, no remote images; CSP on every page | code review |
| Abuse/cost | daily + per-minute limits keyed on user id (Postgres atomic counters), OCR page caps, `AI_KILL_SWITCH` | code |
| Secrets | `.env` git-ignored; `.env.example` has dev defaults only | repo scan (see VERIFICATION_STATUS) |

## Notes
- **Password hashing.** New hashes use scrypt N=2^15, r=8, p=3 (theoretical 128·N·r = 32 MiB), `maxmem` sized per hash (~36 MiB for the default; up to N=2^17 accepted when verifying). **Measured once** (isolated, one hash, not an average): **161 ms** on Node v24.18.0, Windows 11 (10.0.26300), 13th-gen Intel i5-13420H (12 logical cores); resident-set growth was not measurable from a single synchronous call. Existing stored hashes keep verifying with the parameters recorded in each hash (tested for N=2^14 and the earlier default N=2^17,p=1); crafted parameters (huge N, bad p, non-power-of-two) are refused before any allocation. **Concurrency:** one process-wide bounded FIFO semaphore gates hashing AND verification: `SCRYPT_MAX_CONCURRENCY` defaults to **1 when `ENABLE_EMBEDDED_WORKER=true`** (a 512 MiB container also running pdf.js) and 2 otherwise, with a queue cap (`SCRYPT_MAX_QUEUE`, default 32); beyond it the API answers 503 with `Retry-After` instead of queueing without bound. The slot is released on success and on error. Login/signup rate limits run before any hashing. A bug fixed on the way: the dummy hash used for unknown emails was malformed and returned instantly, so login timing revealed whether an account existed; it is now a real hash. Memory under real concurrent logins on a 512 MiB Render container is **not measured** (nothing deployed).
- **Vector-space isolation:** every chunk stores its embedding model; dense search filters on the active model, so vectors from different models are never compared. `pnpm reindex` migrates chunks.
- **Prompt-injection evidence:** document text reaches the model only inside delimited evidence; the model has no tools; output can cite only server-issued ids; a real-model run with a hidden-instruction PDF and a TXT containing an injected line did not obey them (see RAG_EVALUATION).
- **Provider data:** passages go to Groq and Gemini; scanned pages go to Gemini as images. Free-tier terms may permit provider use of data; use paid, no-training tiers for real documents.

## Deletion semantics
Access is revoked when the tombstone transaction commits (retrieval, preview and presign all require `deleted_at IS NULL`). A purge job then deletes the staging and immutable objects (including S3 versions/delete markers when bucketing is versioned), chunks, versions/pages/tables, and **removes every assistant answer that cited the document** (whole answer, since partial redaction cannot be guaranteed), verifying object absence before `purge_state='complete'`. **Not guaranteed:** presigned view URLs issued in the last 60 s stay valid until they expire; text already sent to an AI provider can't be recalled; provider/database backups age out on the host's schedule.

## Residual risks
White/tiny text is flagged not removed; claim support is heuristic; `trust proxy=1` must be verified against the real Render ingress at deploy time; no email verification or password reset yet; no malware scanning; RLS is defense-in-depth, not a barrier against a compromised application role.
