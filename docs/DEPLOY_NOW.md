# Put ViralLens online for a reviewer

About 45 minutes. Plan and price details were checked on 2026-12-12 and change often: confirm them on each site.

## What you will use

| Part | Service | Plan | Cost |
|---|---|---|---|
| Web (Next.js) | Vercel | Hobby (non-commercial use only) | free |
| API + background worker | Render, one web service | **Starter** recommended | about $7/month |
| Database | Neon Postgres with pgvector | Free (1 GB) | free |
| File storage | Cloudflare R2 | Free tier (10 GB) | free |
| AI | Groq + Google AI Studio keys | free tiers | free, with limits |

Why not Render's free web service: it sleeps after 15 minutes idle and takes about a minute to wake, which is what a reviewer would see first. It works for a $0 trial; use Starter while you are being reviewed. Why not Render's free database: it expires after 30 days.

## 0. Before you start
- Rotate any API key that has ever been pasted into a chat or a file you shared.
- Generate two secrets and keep them in a password manager:
  ```bash
  node -e "console.log('APP_MASTER_KEY='+require('crypto').randomBytes(32).toString('base64'))"
  node -e "console.log('PROXY_SECRET='+require('crypto').randomBytes(32).toString('base64url'))"
  ```
  Losing `APP_MASTER_KEY` makes every uploaded file unreadable.
- Make one more strong password for the database role: call it `APP_DB_PASSWORD`.

## 1. GitHub
Create a **private** repository and push. Check first that no secret is tracked: `git ls-files | grep -iE "\.env$|keys"` must print nothing.
Invite the reviewer, or make it public only after you have checked the history.

## 2. Neon (database)
1. Create a project (Postgres 17). Copy the **direct** connection string (not the pooled one). This is `DATABASE_ADMIN_URL`.
2. From your computer, create the tables and the restricted app role (PowerShell):
   ```powershell
   $env:DATABASE_ADMIN_URL="<neon direct url>"; $env:APP_DB_PASSWORD="<APP_DB_PASSWORD>"
   pnpm --filter @virallens/core migrate:prod
   ```
3. `DATABASE_APP_URL` is the same string with the user and password replaced by `vl_app` and `APP_DB_PASSWORD`.
   The app must use this role: row-level security does not protect you if it connects as the owner.

## 3. Cloudflare R2 (files)
1. Create a private bucket `virallens-docs` and an API token with Object Read and Write on that bucket.
2. Endpoint: `https://<account-id>.r2.cloudflarestorage.com`, region `auto`.
3. Set the bucket CORS after you know the Vercel address (step 6).

## 4. Render (API)
New → Web Service → your repo.

- Build: `corepack enable && pnpm install --frozen-lockfile --prod=false`
- Start: `pnpm --filter @virallens/api start`
- Health check path: `/healthz`
- Environment:

| Name | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `ENABLE_EMBEDDED_WORKER` | `true` |
| `DATABASE_APP_URL` | from step 2 |
| `S3_INTERNAL_ENDPOINT`, `S3_PUBLIC_ENDPOINT` | the R2 endpoint |
| `S3_REGION` / `S3_BUCKET` | `auto` / `virallens-docs` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | R2 token |
| `S3_FORCE_PATH_STYLE` | `true` |
| `APP_MASTER_KEY`, `PROXY_SECRET` | from step 0 |
| `WEB_ORIGIN` | your Vercel address (fill in after step 5) |
| `LLM_PROVIDER` / `LLM_FALLBACK` | `groq` / `gemini` |
| `EMBEDDING_PROVIDER` / `OCR_PROVIDER` | `gemini` / `gemini` |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | your keys |

Note the service address, for example `https://virallens-api.onrender.com`. Open `/healthz`: it must say `{"ok":true}`.

## 5. Vercel (web)
Import the repo, set **Root Directory** to `apps/web`, and add:

| Name | Value |
|---|---|
| `API_ORIGIN` | the Render address |
| `NEXT_PUBLIC_API_DIRECT_ORIGIN` | the Render address |
| `NEXT_PUBLIC_S3_ORIGIN` | the R2 endpoint |
| `APP_ORIGIN` | your Vercel address |
| `PROXY_SECRET` | the same value as on Render |

Deploy, then copy the address into `WEB_ORIGIN` (Render) and `APP_ORIGIN` (Vercel) and redeploy both. Exact match, no trailing slash.

## 6. Storage CORS
From your computer (PowerShell), with the R2 values and your Vercel address:
```powershell
$env:S3_INTERNAL_ENDPOINT="<r2 endpoint>"; $env:S3_PUBLIC_ENDPOINT="<r2 endpoint>"; $env:S3_REGION="auto"
$env:S3_BUCKET="virallens-docs"; $env:S3_ACCESS_KEY_ID="<id>"; $env:S3_SECRET_ACCESS_KEY="<secret>"
$env:S3_FORCE_PATH_STYLE="true"; $env:WEB_ORIGIN="https://<your-app>.vercel.app"
pnpm --filter @virallens/core init:storage
```

## 7. Test it like the reviewer (private window)
1. Sign up. Upload a PDF over 5 MB, a spreadsheet and an image.
2. Ask a fact question, a table total, and something the files do not say (it must refuse).
3. Open a citation: the original page appears with the line highlighted.
4. Upload a newer version and ask again: the old value must not appear.
5. Delete a document and ask about it: nothing.
6. Sign up as a second user: they must see none of it.

If a step fails: browser console error naming `connect-src` or CORS → `WEB_ORIGIN` / `NEXT_PUBLIC_S3_ORIGIN` mismatch; every request 403 → `PROXY_SECRET` differs; upload stays "processing" → check Render logs for the worker and `ENABLE_EMBEDDED_WORKER=true`.

## Honest limits to tell the reviewer
- Free AI tiers have small daily quotas; heavy testing can exhaust them.
- Free-tier AI providers may use what is sent to them: test with non-sensitive documents.

## What to send
The Vercel address, the repo, and a 3–5 minute video (script: `docs/DEMO_SCRIPT.md`). Say in one line that the first request may be slow if you chose a free plan.

## Sources for plan details
[Neon free plan](https://neon.com/docs/introduction/free-plan) · [Cloudflare R2 pricing](https://developers.cloudflare.com/r2/pricing) · [Vercel Hobby](https://vercel.com/docs/plans/hobby) · [Render free tier (third-party summary)](https://justinmckelvey.com/blog/is-render-free)
