# Deployment (Vercel + Render + R2)

Status: **configuration prepared, not deployed.** Everything below is a checklist to run, and the items marked PENDING DEPLOY stay unverified until run on the live URL. Pricing and plan limits change: confirm them on your accounts.

## 0. Order of operations
1. Private GitHub repo → push (history is already scrubbed of private paths and secrets; re-run the scan before pushing).
2. Cloudflare R2 bucket → 3. Render Postgres → 4. Render API (+ worker) → 5. Vercel web → 6. update CORS/origins with the Vercel URL → 7. live smoke test.

## 1. Cloudflare R2 (private bucket) and the browser origin
Create bucket `virallens-docs` and an API token with Object Read & Write. Endpoint `https://<account>.r2.cloudflarestorage.com`, region `auto`.

**Use `S3_FORCE_PATH_STYLE=true`.** The origin a browser contacts depends on the addressing mode, and the web app's CSP (`connect-src` for the direct PUT and PDF fetch, `img-src` for thumbnails) must list *exactly* that origin:
- path style (`true`): `https://<account>.r2.cloudflarestorage.com` (bucket is in the URL path) — **one origin**, recommended;
- virtual-hosted (`false`): `https://<bucket>.<account>.r2.cloudflarestorage.com` — a different origin, which a CSP written for the account endpoint would block.
This is covered by tests (`r2-origin.test.ts`, `r2-origin-path.test.ts`) that read the origin from a real presigned URL. Do not guess it: run `pnpm --filter @virallens/core s3-origin` with the production `S3_*` variables and paste the printed value into Vercel's `NEXT_PUBLIC_S3_ORIGIN`. No wildcard or extra origins are needed or allowed.

Run `pnpm init:storage` with `WEB_ORIGIN=https://<your-app>.vercel.app`: it sets bucket CORS to that single origin, methods `PUT, GET, HEAD`, headers `content-type, x-amz-checksum-sha256, x-amz-*`, exposing `ETag`. The AWS SDK client uses `requestChecksumCalculation: "WHEN_REQUIRED"` and the signed URL carries no `x-amz-sdk-checksum-algorithm` (tested). **PENDING DEPLOY:** a real browser PUT into Cloudflare R2. Local RustFS working does not prove R2's signed-header behaviour.

## 2. Render Postgres bootstrap (3 steps)
1. Create Postgres 17; note the **admin** connection URL.
2. If your admin role cannot `CREATE ROLE`, run once as admin: `CREATE ROLE vl_app LOGIN PASSWORD '<strong>' NOSUPERUSER NOBYPASSRLS;` (the migration fails with this exact instruction if the role is missing and can't be created).
3. Set `DATABASE_ADMIN_URL` (migrations, used once per release with an advisory lock) and `DATABASE_APP_URL=postgres://vl_app:<password>@<internal-host>/<db>` (runtime). `CREATE EXTENSION vector, pg_trgm` runs in migration 001; both are supported on Render Postgres. The migration sets `vl_app`'s password from `APP_DB_PASSWORD` when permitted.

## 3. Render services (`render.yaml`)
- **API web service**: start `pnpm --filter @virallens/api start`; pre-deploy `pnpm --filter @virallens/core migrate:prod` (paid plans; otherwise run migrations from your machine against the external URL). Health `/healthz`, readiness `/readyz` (checks schema version, pgvector, queue).
- **Worker**: a separate background worker (`pnpm --filter @virallens/worker start`), **or** set `ENABLE_EMBEDDED_WORKER=true` on the API and omit the worker service to save cost (same code path; say so honestly in the demo).
- Env: `WEB_ORIGIN` (exact Vercel origin), `PROXY_SECRET` (random 32+ bytes, identical on Vercel), `COOKIE_SECURE=true`, `LLM_PROVIDER=groq`, `LLM_FALLBACK=gemini`, `EMBEDDING_PROVIDER=gemini`, `OCR_PROVIDER=gemini`, `GROQ_API_KEY`, `GEMINI_API_KEY`, `S3_*`. **API keys exist only on Render, never on Vercel.**
- Free web services sleep: the UI retries reads with a visible "waking the server" banner, but a paid always-on plan is needed for a reliable demo. **PENDING DEPLOY:** confirm Render's proxy hop count before relying on `trust proxy = 1` (rate limits key on the authenticated user and on the IP the Next.js proxy forwards, so a wrong hop count degrades only the IP signal).

## 4. Vercel (`apps/web`)
Root directory `apps/web`. Env: `API_ORIGIN`, `PROXY_SECRET`, `APP_ORIGIN`, `NEXT_PUBLIC_API_DIRECT_ORIGIN` (the Render origin, used for SSE only), `NEXT_PUBLIC_S3_ORIGIN` (the value printed by `pnpm --filter @virallens/core s3-origin`). `pdfjs` assets are copied into `public/` by the build. `transpilePackages: ["@virallens/shared"]` is configured; the production build passes locally.

## 5. Live smoke test (incognito) — all PENDING DEPLOY
Sign up → upload a >5 MB PDF (proves bytes bypass Vercel and R2 CORS works) → ask a factual and a table question (direct SSE ticket) → open the citation (highlight + Lens) → ask an unanswerable question → re-upload the same filename (collision prompt → v2, no stale answers) → delete (access revoked, saved answer removed) → second account sees nothing of the first.

## Privacy note for the live demo
Free-tier Groq/Gemini keys may permit provider use of prompts and images. Use synthetic documents on a free-tier demo, say so in the README, and use paid, no-training tiers for any real data.

## Encryption settings (required)
Set `APP_MASTER_KEY` (32 random bytes, base64) on every backend service before the first upload, keep a copy in a password manager, and never change it without moving the old value to `APP_MASTER_KEY_PREV`. `API_PUBLIC_ORIGIN` is the URL browsers use for downloads; on Render it defaults to the service URL.
