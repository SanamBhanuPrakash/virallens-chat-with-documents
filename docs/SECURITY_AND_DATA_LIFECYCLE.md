# Security and data lifecycle

| Area | Control | Evidence |
|---|---|---|
| Tenant isolation | `ENABLE`+`FORCE` RLS with `USING` and `WITH CHECK` on 12 tenant tables; app role is non-superuser, `NOBYPASSRLS`, owns nothing; queue reachable only via definer functions | `packages/core/test/db.test.ts` (real Postgres, real role), `scripts/smoke.mjs` cross-user checks |
| Context leakage | transaction-local GUC; bare pooled query after a tenant tx sees 0 rows | `db.test.ts` |
| AuthN | scrypt password hashes, opaque 256-bit session token (hash stored), HttpOnly SameSite=Lax host-only cookie, constant-time dummy hash on unknown email, per-IP+email and per-IP limits | smoke, code |
| CSRF | proxy requires exact `Origin` on mutating calls + SameSite=Lax + JSON-only bodies | `apps/web/test/proxy.test.ts` |
| Proxy | path/method allowlist, only the session cookie forwarded, internal headers overwritten, `Cache-Control: no-store`, every `Set-Cookie` forwarded separately | `proxy.test.ts` |
| Upload | signed checksum/length/type, finalize re-hash + magic bytes + immutable copy, short TTL, size/page/quota caps | `smoke.mjs`; presigned header bug caught & fixed |
| SSE | ticket in header only, single use, 30 s, origin- and conversation-bound, exact-origin CORS | `smoke.mjs` (replay and wrong-origin rejected) |
| Prompt injection | document text is data in delimited evidence; no tools; output can only cite server-issued ids; fabricated ids withhold the answer; hidden text excluded/flagged | `verify.test.ts`, `extract.test.ts` |
| XSS | React escaping only; no raw HTML, no `dangerouslySetInnerHTML`, no remote images; CSP on every page | code review |
| Abuse/cost | daily + per-minute limits keyed on user id (Postgres atomic counters), OCR page caps, `AI_KILL_SWITCH` | code |
| Secrets | `.env` git-ignored; `.env.example` has dev defaults only | repo scan (see VERIFICATION_STATUS) |

## Deletion semantics
Access is revoked when the tombstone transaction commits (retrieval, preview and presign all require `deleted_at IS NULL`). A purge job then deletes the staging and immutable objects (including S3 versions/delete markers when bucketing is versioned), chunks, versions/pages/tables, and **removes every assistant answer that cited the document** (whole answer, since partial redaction cannot be guaranteed), verifying object absence before `purge_state='complete'`. **Not guaranteed:** presigned view URLs issued in the last 60 s stay valid until they expire; text already sent to an AI provider can't be recalled; provider/database backups age out on the host's schedule.

## Residual risks
White/tiny text is flagged not removed; claim support is heuristic; `trust proxy=1` must be verified against the real Render ingress at deploy time; no email verification or password reset yet; no malware scanning; RLS is defense-in-depth, not a barrier against a compromised application role.
