# Put ViralLens online without a payment card

About 40 minutes. Plan details were checked on 2026-12-13 and change often: confirm them on each site. If any step asks for a card, stop: nothing here should need one.

## What you will use

| Part | Service | Plan |
|---|---|---|
| Code | GitHub (private repository) | free |
| Database **and file storage** | Neon Postgres with pgvector | Free (1 GB) |
| API + background worker | Render, one web service | Free |
| Web (Next.js) | Vercel | Hobby (non-commercial use only) |
| AI | Groq + Google AI Studio keys | free tiers |

No object-storage account is needed: with `STORAGE_DRIVER=database`, uploaded files are kept in Postgres, encrypted with your master key. (The S3 driver still works if you later want Cloudflare R2 or similar: see `DEPLOYMENT.md`.)

## 0. Two secrets and a password
```bash
node -e "console.log('APP_MASTER_KEY='+require('crypto').randomBytes(32).toString('base64'))"
node -e "console.log('PROXY_SECRET='+require('crypto').randomBytes(32).toString('base64url'))"
```
Keep both in a password manager. Losing `APP_MASTER_KEY` makes every uploaded file unreadable. Also invent a strong database password, called `APP_DB_PASSWORD` below (letters and digits only, so it needs no escaping in a URL).
Rotate any AI key that was ever pasted into a chat or a shared file.

## 1. GitHub
Create a **private** repository and push. Nothing secret may be tracked: `git ls-files | grep -iE "\.env$|keys"` must print nothing.

## 2. Neon (database)
1. Sign up at neon.com with GitHub. Create a project with **Postgres 17**, in a region close to where you will put Render.
2. Copy the **direct** connection string (turn "connection pooling" off). This is `DATABASE_ADMIN_URL`.
3. On your computer (PowerShell, in the project folder), create the tables and the restricted app role:
   ```powershell
   $env:DATABASE_ADMIN_URL="<the direct connection string>"
   $env:APP_DB_PASSWORD="<APP_DB_PASSWORD>"
   pnpm --filter @virallens/core migrate:prod
   ```
4. `DATABASE_APP_URL` is the same string with the user name and password replaced by `vl_app` and `APP_DB_PASSWORD`.
   The app **must** use this role: row-level security does not protect you if it connects as the owner.

## 3. Render (API and worker)
1. Sign up at render.com with GitHub. New → **Web Service** → your repository → instance type **Free**.
2. Build command: `corepack enable && pnpm install --frozen-lockfile --prod=false`
3. Start command: `pnpm --filter @virallens/api start`
4. Health check path: `/healthz`
5. Environment variables:

| Name | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `NODE_ENV` | `production` |
| `COOKIE_SECURE` | `true` |
| `ENABLE_EMBEDDED_WORKER` | `true` |
| `STORAGE_DRIVER` | `database` |
| `DATABASE_APP_URL` | from step 2.4 |
| `APP_MASTER_KEY`, `PROXY_SECRET` | from step 0 |
| `WEB_ORIGIN` | `https://placeholder.vercel.app` for now (step 4 gives the real one) |
| `LLM_PROVIDER` / `LLM_FALLBACK` | `groq` / `gemini` |
| `EMBEDDING_PROVIDER` / `OCR_PROVIDER` | `gemini` / `gemini` |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | your keys |

6. When it has deployed, note the address (for example `https://virallens-api.onrender.com`) and open `/healthz` on it: it must say `{"ok":true}`.

## 4. Vercel (web)
1. Sign up or in at vercel.com with GitHub. **Add New → Project** → your repository.
2. Set **Root Directory** to `apps/web`.
3. Environment variables:

| Name | Value |
|---|---|
| `API_ORIGIN` | the Render address |
| `NEXT_PUBLIC_API_DIRECT_ORIGIN` | the Render address |
| `NEXT_PUBLIC_S3_ORIGIN` | the Render address (uploads go there) |
| `APP_ORIGIN` | your Vercel address |
| `PROXY_SECRET` | the same value as on Render |

4. Deploy. Copy the Vercel address. Set it as `WEB_ORIGIN` on Render and `APP_ORIGIN` on Vercel, then redeploy both.
   Exact match: `https://`, no trailing slash. Changing a `NEXT_PUBLIC_` value needs a new Vercel build.

## 5. Keep it awake while you are being reviewed
A free Render service sleeps after 15 minutes without traffic and takes about a minute to wake. Point a free uptime monitor (for example UptimeRobot; check it asks for no card) at `https://<your-api>.onrender.com/healthz` every 10 minutes. `/healthz` does not touch the database, so Neon can still sleep and stay within its free compute hours.

## 6. Test it like the reviewer (private window)
1. Sign up. Upload a PDF, a spreadsheet, an image and a code file.
2. Ask a fact, a table total, and something the files do not say (it must refuse).
3. Open a citation: the original page appears with the line highlighted.
4. Make a folder, upload into it, ask the folder. Press Summarise on a document.
5. Upload a newer version and ask again: the old value must not appear.
6. Delete a document and ask about it: nothing.
7. Sign up as a second user: they must see none of it.

| If you see | Cause |
|---|---|
| Upload fails, console mentions `connect-src` or CORS | `WEB_ORIGIN` or `NEXT_PUBLIC_S3_ORIGIN` does not match exactly |
| Every request is 403 | `PROXY_SECRET` differs between Render and Vercel |
| Render fails to start: "check: ..." | the named variable is missing or wrong |
| `password authentication failed` | `DATABASE_APP_URL` user or password; rerun step 2.3 to reset it |
| File stays "processing" | Render logs; `ENABLE_EMBEDDED_WORKER` must be `true` |

## Honest limits to tell the reviewer
- The free server is small: sign-in, uploads and reading long files are slower than on your computer.
- 1 GB of database holds everything, files included. The app caps each account at 500 MB and each file at 25 MB.
- Free AI tiers have small daily quotas. If the embedding quota runs out, uploads still work and are searched by words.
- Free-tier AI providers may use what is sent to them: test with non-sensitive documents.

## What to send
The Vercel address, the repository (invite the reviewer), and a 3–5 minute video (script: `DEMO_SCRIPT.md`).

## Sources for plan details
[Neon pricing](https://neon.com/pricing) (states no card for the free plan) · [Neon free plan](https://neon.com/docs/introduction/free-plan) · [Render free platforms](https://render.com/articles/platforms-with-a-real-free-tier-for-developers-in-2026) · [Vercel Hobby](https://vercel.com/docs/plans/hobby)
