# ViralLens

Ask questions of your own documents and **check every answer against the original page**. A wrong answer is worse than no answer, so the product's job is as much to refuse and to show its evidence as it is to answer.

![ViralLens landing page](docs/screenshots/landing.png)

> **Status.** Built and verified locally against real providers (Groq for answers, Gemini for embeddings and scanned-page OCR). **Not yet deployed** (needs hosting accounts and your go-ahead); deployment steps are in [docs/DEPLOY_NOW.md](docs/DEPLOY_NOW.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Exactly what was and wasn't verified: [docs/VERIFICATION_STATUS.md](docs/VERIFICATION_STATUS.md).

| Measured on a real model (26 questions, 8 documents) | |
|---|---|
| Correct answers (incl. paraphrase, follow-ups, conflicting sources, tables, a scanned page, two unseen real PDFs) | **21 / 21** |
| Questions the documents can't answer → refused | **5 / 5** |
| Valid, verified citations on answered questions | **21 / 21** |
| Chunks from a superseded version after replacing it · chunks seen by another user | **0 · 0** |
| Answer latency p50 / p95 (Groq `gpt-oss-120b`, end to end) | **2.5 s / 5.6 s** |

An **independent holdout** on two documents I had never used (BERT paper, NIST Cybersecurity Framework) scored **12/15 answers, 4/4 refusals, 2/2 table numbers** on its first, handicapped run, and exposed three real defects that are now fixed but **not yet re-measured end to end** (the Gemini free daily embedding quota ran out). Read [docs/RAG_EVALUATION.md](docs/RAG_EVALUATION.md) before trusting any of these: the corpus is small, the author wrote the questions, and the first run scored 17/21; its failures were two real bugs (fixed and logged), after which it reached 21/21.

**Live:** https://virallens-lilac.vercel.app (web on Vercel; API and worker on Render's free plan, database and files on Neon, both in Singapore). Sign up with any email. A free server sleeps when idle, so the first request can take up to a minute.

## Run it

Requirements: Node 22+ and Docker running. One command starts everything:
```bash
node scripts/start.mjs               # Windows: double-click start.bat
```
Then open http://localhost:3000. It creates `.env` with fresh local secrets on first run, installs, starts Postgres + storage, migrates and runs API, worker and web. With no AI keys it runs a clearly labelled development mode; add `GROQ_API_KEY` / `GEMINI_API_KEY` to `.env` (never commit it) for real answers.

By hand: `cp .env.example .env` · `docker compose up -d` · `pnpm install` · `pnpm run setup` (note `run`: `pnpm setup` is a pnpm built-in) · `pnpm dev`.
Encryption at rest and 2FA need a master key: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` into `APP_MASTER_KEY` (see `.env.example`). Without it files are stored unencrypted and 2FA is off; the UI says so.

Design explorations: `open-design-lab.bat` serves ten complete alternative art directions of the workspace at http://localhost:5177 (or open `design-lab/index.html` directly).

For an instant local account with the sample documents already loaded: `pnpm seed:demo` (login `demo@example.com` / `Demo-Local-2026!`, a throwaway local-only credential).

Without keys the app runs a clearly labelled development mode (an extractive test model and keyword-hash embeddings; the UI says so). In the app, **“Load sample documents”** gives you a contract, a report and a policy to try immediately, plus a revised contract (same name → the version prompt) and a hidden-text test document from the command palette (`Ctrl/⌘ K`).

Providers (`.env`): `LLM_PROVIDER=groq|gemini|anthropic|openai`, `LLM_FALLBACK` (answers if the primary fails before producing text), `EMBEDDING_PROVIDER=gemini|openai`, `OCR_PROVIDER=gemini|anthropic|openai`. Model ids were checked against each provider's live `/models` endpoint; `gemini-3.8-flash` exists but measured 74 s to first token, so the defaults are Groq `openai/gpt-oss-120b` (0.8 s) and Gemini `gemini-3.5-flash-lite` (1.2 s). Changing the embedding model never mixes vector spaces: retrieval only compares vectors from the current model, and `pnpm reindex` migrates the rest.

Tests: `pnpm test` (263: real-Postgres RLS, queue, stale-worker fencing, concurrent finalize, API boundary, stream cancellation, scrypt + semaphore, provider fallback and quota, R2 origin, extraction fixtures, chunking, verification, proxy, SSE). Live checks: `node scripts/smoke.mjs`, `node scripts/eval.mjs`, `pnpm --filter @virallens/core bench`.

## How it works

```
Browser ──JSON──▶ Next.js /api/v1/* proxy (Vercel) ──X-Proxy-Secret──▶ Express API (Render) ──▶ Postgres + pgvector (RLS)
   │                                                                        ▲  └─ queue fns ─▶ Worker (TS) ─▶ pdf.js · OCR · embeddings
   ├──PUT file bytes (presigned, checksum-bound)───────────────▶ private S3/R2 bucket ◀── API/worker (immutable copy)
   └──fetch() SSE + one-time ticket (Authorization header)──────▶ Express API (never through Vercel)
```
1. **Upload.** Intent → direct PUT to private storage (checksum, length and type are in the signed request) → finalize. Finalize re-hashes, checks magic bytes and copies to a **server-owned immutable key**; the worker reads only that copy, because a presigned URL can be replayed until it expires.
2. **Read.** A separate TypeScript worker (Postgres queue: leases, heartbeats, backoff, dead-letter) extracts each page with pdf.js: column-aware reading order, geometric tables with a precision gate (header repeated on every table chunk, multi-page tables merged), and detection of invisible `Tr=3`, off-page and white text. Scanned pages go to bounded vision OCR (max 15 per document), and every page is labelled `digital`, `vision_ocr` or `unreadable`. A thumbnail and three starter questions are generated per document. Progress shown in the library is the worker's real stage and count.
3. **Retrieve.** Dense (pgvector; exact filtered search below 5,000 chunks, HNSW above), full-text and trigram/identifier matching, fused with RRF, with a per-document cap so one long PDF can't crowd out another. A condenser resolves follow-ups like “and what about flights?”.
4. **Answer and verify.** The model sees opaque evidence tags. Its draft streams labelled *Draft, not yet verified*. The server then checks every tag against the exact retrieval snapshot, that each number's **value** appears in the cited text (`$1.2M` = `1,200,000`, “thirty” = `30`, “forty” ≠ `30`), and uses semantic similarity to rescue correct paraphrases; unsupported sentences are removed and a fabricated tag withholds the answer. If the first draft fails, it is regenerated **once**; only then is the answer withheld. Finally a locked, live re-check confirms every cited document is still current and not deleted, and the answer and its citations commit atomically.
5. **See the evidence.** One click opens the original page with the cited line highlighted and a magnified “Lens” crop, on a dark reading desk.
6. **Versions and deletion.** “Upload new version” plus a same-name prompt; the old version stops being used the moment the new bytes are accepted, and a stale worker cannot publish over a newer generation. Delete revokes access in one transaction, then purges objects, text, vectors and any saved answer that quoted it, and verifies it.

Design rationale and the motion system: [docs/DESIGN.md](docs/DESIGN.md).

**Two checks after drafting.** (1) Deterministic: every sentence cites a real passage and its numbers occur there. (2) A second model pass asks whether that passage actually supports the sentence and whether the answer addresses the question; unsupported sentences are removed and near-misses are labelled. **Table arithmetic is done by code:** the model names the values ({{sum: a | b}}), the server verifies each one is in the cited passage, computes, and prints the working.

**Files and folders.** PDF, Word, PowerPoint, Excel (including legacy .doc/.xls/.ppt), OpenDocument, RTF, EPUB, email, notebooks, images (OCR) and any text file, including code and config. Group documents into folders and ask a whole folder or chosen files. *Summarise* gives the main points of a document, each tied to a page and checked like an answer. If the embedding quota runs out, uploads still succeed and are searched by words until `pnpm reindex`.

**Where files live.** S3-compatible storage by default. `STORAGE_DRIVER=database` keeps them encrypted inside Postgres, so the whole app can be hosted without an object-storage account or a payment card: see [docs/DEPLOY_NOW.md](docs/DEPLOY_NOW.md). Trade-off: simpler hosting, but the database holds the bytes (fine for a demo, not for large volume).

**Using it.** Every answer has a *Why this answer* panel (what was searched, kept and removed, and any calculation) and may suggest follow-ups. Failed files can be retried, originals downloaded, conversations renamed and exported as Markdown; drafts survive a reload, you can paste to upload, and `?` lists the shortcuts. If something will not start, run `pnpm run doctor` (not `pnpm doctor`, a pnpm built-in): it checks Node, Docker, ports, `.env`, migrations and storage and prints the fix.

## Decisions and trade-offs
- **Postgres does everything** (vectors, full-text, trigram, queue, rate limits). One system to secure; `ENABLE`+`FORCE` row-level security on every tenant table with a non-owner `NOBYPASSRLS` role. Trade-off: no dedicated vector database; fine to the low millions of chunks.
- **Provenance, not entailment.** The checks prove that a claim cites a real, current passage and that its numbers match; they cannot prove a paraphrase means the same thing. So the UI makes the source one click away and flags paraphrased sentences.
- **Honest free-tier engineering.** Gemini's free embedding quota is about 100 inputs a minute (measured), so ingestion is paced with retry-after handling and shows real progress instead of hanging.
- **Fallback over failure.** If Groq fails before producing text, Gemini answers.

## Not built, and why
Sharing and SSO, reranking, email verification and password reset (needs an email provider), version diff, malware scanning (not claimed), key rotation re-wrap job (rotation works for reads; old files keep the old wrapped key until re-uploaded), observability dashboards and backups/DR runbook.

## Biggest risks
1. **Semantic support is unproven**: a subtly wrong paraphrase with a correct citation can pass.
2. **Table recall on real PDFs is imperfect**: on the Transformer paper the detector finds 2 tables and misses the multi-row-header BLEU table (its text is still searchable as prose). Precision was fixed after a real-PDF run showed 14 false tables.
3. **White or tiny text** can't always be told from design; it is flagged, not removed.
4. **Third-party processing.** Passages go to Groq and Gemini; scanned pages go to Gemini as images. Free-tier terms may allow provider use of data, so don't upload sensitive documents to a free-tier demo; a paid tier is required for real confidentiality.
5. **Cost abuse on a public URL**: per-user daily limits, OCR/page caps and an `AI_KILL_SWITCH` exist; set provider-side budgets too.

## Demo limits
25 MB and 300 pages per file, 50 documents / 500 MB per workspace, 40 uploads and 200 questions per day per user (configurable).

More: [CLAUDE.md](CLAUDE.md) · [docs/AI_MISTAKES_LOG.md](docs/AI_MISTAKES_LOG.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SECURITY_AND_DATA_LIFECYCLE.md](docs/SECURITY_AND_DATA_LIFECYCLE.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)

| | |
|---|---|
| ![Evidence desk, light](docs/screenshots/evidence-light.png) | ![Evidence desk, dark](docs/screenshots/evidence-dark.png) |
| ![Same-name version prompt](docs/screenshots/version-prompt.png) | ![Mobile](docs/screenshots/mobile.png) |
