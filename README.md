# ViralLens

Upload your own documents, ask questions in plain language, and **check every answer against the original page**. A wrong answer is worse than no answer, so the product's job is as much to refuse and to show its evidence as it is to answer.

> **Status (read this first).** The full pipeline is built and verified locally (signup → direct-to-storage upload → TypeScript PDF extraction → hybrid retrieval → streamed answer → server-verified citations → version replacement → hard delete). Real-LLM answer quality, vision OCR, and the Vercel/Render deployment are **not yet verified**: they need provider keys and hosting accounts. Exact status per item: [docs/VERIFICATION_STATUS.md](docs/VERIFICATION_STATUS.md). Without keys the app runs a clearly labelled **development mode** (built-in extractive test model + hashed-keyword embeddings); the UI says so.

## Run it (one command for infra, three for the apps)

Requirements: Node 22+, pnpm 10, Docker.
```bash
cp .env.example .env            # local dev defaults only; no real secrets in the repo
docker compose up -d            # Postgres 17 + pgvector, and S3-compatible storage (RustFS)
pnpm install && pnpm migrate && pnpm init:storage
pnpm dev:api & pnpm dev:worker & pnpm dev:web      # http://localhost:3000
```
Real answers need a provider. Set in `.env`: `LLM_PROVIDER=anthropic|openai|gemini` + its key, and `EMBEDDING_PROVIDER=openai|gemini`. Gemini alone (one key) covers generation, embeddings and OCR. **Changing the embedding model requires re-indexing**; vectors from different models are never mixed in one index.

Tests: `pnpm test` (unit + real-Postgres RLS/queue tests + web). End-to-end: `node scripts/smoke.mjs` and `node scripts/eval.mjs` against a running stack. Synthetic fixtures are in `fixtures/` (`pnpm --filter @virallens/core exec tsx src/scripts/make-fixtures.ts` regenerates them).

## How it works

```
Browser ──JSON──▶ Next.js /api/v1/* proxy (Vercel) ──X-Proxy-Secret──▶ Express API (Render) ──▶ Postgres + pgvector (RLS)
   │                                                                        ▲  └─ queue fns ─▶ Worker (TS) ─▶ pdf.js, OCR, embeddings
   ├──PUT file bytes (presigned)───────────────────────────────▶ private S3/R2 bucket ◀── API/worker (immutable copy)
   └──fetch() SSE + one-time ticket (Authorization header)──────▶ Express API (never through Vercel)
```
1. **Upload.** The browser asks for an *upload intent*, hashes the file (SHA-256), PUTs the bytes straight to the private bucket (the checksum, length and type are part of the signed request), then calls *finalize*. Finalize re-reads the object, re-checks size/hash/magic bytes, and copies it to a **server-owned immutable key**; the worker only ever reads that copy, because a presigned URL can be replayed until it expires.
2. **Read.** The worker (a separate TypeScript process, Postgres-backed queue with leases, backoff and dead-lettering) extracts each PDF page with pdf.js: coordinate-based reading order with column detection, geometric table reconstruction (header repeated on every table chunk, multi-page tables merged), and detection of invisible (`Tr=3`) text, off-page text and white text. Scanned pages (<30 characters plus a page-sized image) go to a bounded vision-OCR adapter (max 15 pages per document, disclosed per page). Every page is labelled `digital`, `vision_ocr` or `unreadable`, and shown in the document's diagnostics. TXT and Markdown are supported; DOCX/CSV/XLSX are deliberately not.
3. **Retrieve.** Dense (pgvector, exact filtered search below 5,000 chunks, HNSW above), full-text, and trigram/identifier matching are fused with Reciprocal Rank Fusion, with a per-document cap so one long PDF can't crowd out another. A query condenser resolves "what about that one?" follow-ups.
4. **Answer + verify.** The model sees opaque evidence tags (`[E1]`…). Its draft streams to the browser labelled *Draft, not yet verified*. When it finishes, the server checks every tag against the exact retrieval snapshot, that each number appears in the cited text, that most content words do, and re-checks (under row locks) that each cited document is still current and not deleted. Unsupported sentences are removed; a fabricated tag withholds the whole answer. Only then is the answer saved and `citations_verified` sent. These checks prove *provenance and grounding*, not semantic entailment, so the UI always lets you open the highlighted page.
5. **Versions.** "Upload new version" on any document, plus a prompt when you upload a same-named file. The old version stops being eligible at the moment the new bytes are accepted (not when the intent is created), and an old worker cannot publish over a newer generation.
6. **Delete.** One transaction tombstones the document (access is revoked at commit), then a job deletes the objects, text, vectors and tables, and removes any saved answer that quoted it; the purge is verified against storage before it is marked complete.

## Decisions and trade-offs

- **Postgres does everything** (vectors, full-text, trigram, queue, rate limits): one system to run and secure, row-level security on every tenant table (`ENABLE` + `FORCE`, non-owner `NOBYPASSRLS` app role). Trade-off: no dedicated vector DB; fine to the low millions of chunks.
- **No streaming-then-trust.** Streaming raw model output as the final answer would let unverified text look verified; the draft is visibly provisional.
- **Same-origin proxy + direct SSE.** Cookies stay host-only on the app origin; the long-lived stream bypasses Vercel with a single-use 30-second ticket in a header (never a URL).
- **Honest degradation.** Unreadable pages, hidden text and dev mode are surfaced in the UI, and an answer cannot claim "not in the document" when pages were unreadable.

## Not built, and why
DOCX/CSV/XLSX (no reliable page provenance in the time), collaboration/sharing and SSO (single-user workspaces keep the privacy model simple), **deterministic table arithmetic** (the model is told not to calculate; a decimal-safe calculator with a cell-level trace is the first P1 item), reranking, email verification and password reset (needs an email provider), version diff, account export/deletion, malware scanning (not claimed).

## Biggest risks
1. **Semantic support is unproven.** The deterministic checks catch fabricated sources and wrong numbers, not a subtly wrong paraphrase. Measured answer correctness needs a real model and a labelled set.
2. **White or tiny text** can't always be told from a legitimate design; it is flagged, not removed.
3. **Vision OCR sends page images to a third party** (disclosed in Account → privacy); OCR output is probabilistic.
4. **Cost abuse on a public URL**: per-user daily limits, OCR/page caps and an `AI_KILL_SWITCH` exist; provider-side budgets must also be set.
5. **Backups/provider retention** outlast deletion; stated, not hidden.

## Demo limits
25 MB and 300 pages per file, 50 documents / 500 MB per workspace, 40 uploads and 200 questions per day per user (all configurable).

More: [CLAUDE.md](CLAUDE.md) (AI setup) · [docs/AI_MISTAKES_LOG.md](docs/AI_MISTAKES_LOG.md) · [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · [docs/SECURITY_AND_DATA_LIFECYCLE.md](docs/SECURITY_AND_DATA_LIFECYCLE.md) · [docs/RAG_EVALUATION.md](docs/RAG_EVALUATION.md)
