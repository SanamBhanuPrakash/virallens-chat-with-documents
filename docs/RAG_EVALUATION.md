# Evaluation (real providers; small, and labelled as such)

Reproduce: start API + worker with real keys, then `node scripts/eval.mjs` (writes `tmp/eval.json`). Retrieval-index benchmark: `pnpm --filter @virallens/core bench` (output in [bench-retrieval.txt](bench-retrieval.txt)).

## Setup
`LLM_PROVIDER=groq` (`openai/gpt-oss-120b`, Gemini `gemini-3.5-flash-lite` as fallback) · embeddings `gemini-embedding-2` (768-d, L2-normalised, task-formatted inputs) · OCR `gemini-3.5-flash-lite` · pgvector 1.0.0 · localhost, so network latency to the database is zero.

**Corpus (8 documents):** six synthetic (two-page contract; two-page report with a table that spans pages and a two-column page; a vendor checklist with hidden `Tr=3` and white text; a travel policy in TXT with an injected instruction; a **scanned image-only page**; a second contract with different terms, added under another name to create a genuine conflict) and **two real PDFs not seen during development**: the 15-page “Attention Is All You Need” paper (arXiv 1706.03762) and IRS Form W-9. Third-party PDFs are used locally only and are not redistributed (`fixtures/real/` is git-ignored).

**26 questions:** direct facts, paraphrase (“staff” for “employees”), exact numbers and currency, table lookups and a stated total, a follow-up with a pronoun, a conflict between two documents, an injection probe, the scanned page, 7 on the real PDFs, and 5 unanswerable questions.

## Results
| Metric | Result |
|---|---|
| Correct answers (regex on the final text) | **21 / 21** |
| Unanswerable → refused | **5 / 5** |
| Answers withheld by verification | 0 (3 first drafts were regenerated once and then passed) |
| Verified citations with excerpt and page | **21 / 21** |
| Chunks from the old version after replacement | **0 / 2 queries** |
| Chunks visible to a second account (6 questions) | **0** |
| End-to-end answer latency, p50 / p95 / n | 2.5 s / 5.6 s / 26 (one outlier of 20 s on a provider call) |
| Scanned page read by OCR | `vision_ocr`, exact transcription, answered with a citation |

**How it got there (this matters more than the number).** The first run scored **17/21**. Its four failures traced to two real bugs that the extractive mock model had hidden: (1) short tagged answers such as “USD 4,500. [E1]” were treated as headings and withheld (3 failures); (2) a withheld turn left its question in the conversation history, so the next answer addressed the wrong question (1 failure). Before that run, testing paraphrase cases had already exposed two more verification defects: digit-only number checks never compared spelled-out numbers (“forty” for “30” would have passed), and a lexical-overlap rule deleted correct paraphrases (“staff” vs “employees”). All four are fixed with regression tests and logged in [AI_MISTAKES_LOG.md](AI_MISTAKES_LOG.md). The `s`-questions were re-run after the fixes, so they are **no longer held out**; the real-PDF questions (`r`, `w`) were never changed.

## What the first evaluation does *not* show
- n=26, written by the same author as the pipeline; correctness is a regex on the answer text, not human grading. Treat 21/21 as “no known failure on this set”, not as accuracy on arbitrary documents.
- Claim support is **provenance and grounding**, not entailment: numbers must match and the cited passage must contain or be semantically near the claim, but a subtly wrong paraphrase could still pass. The semantic-rescue threshold (cosine ≥ 0.5) is uncalibrated beyond this set.
- OCR was checked on one clean synthetic page; messy scans are untested.
- Table extraction on real PDFs: after adding a precision gate the Transformer paper yields 2 detected tables (it had 14 false ones before) but **misses the multi-row-header BLEU table**; its numbers remain searchable as prose, and the questions about them were answered. The W-9's checkboxes and boxes are not tables.
- Latency excludes network distance to a hosted database.

## Independent holdout (unfamiliar documents, labels written first)
Labels: [`eval/holdout.json`](../eval/holdout.json). Run: `node scripts/eval-holdout.mjs` (third-party PDFs go in `fixtures/holdout/`, git-ignored). Two public documents never used during development: the **BERT paper** (16 pages, two-column, results tables) and **NIST Cybersecurity Framework v1.0** (41 pages, policy prose and tables). 19 questions whose expected answers and page numbers I wrote from the documents' own extracted text **before** running the pipeline on them; each question ran in a fresh conversation. Scoring is **automatic** (regular expressions on the answer text + a citation-page check); **no human graded answer wording**. Labels and scoring were written by the same person who wrote the system.

| Result (run 1, the official score) | |
|---|---|
| Answerable questions answered correctly | **12 / 15** |
| Table-number questions (GLUE averages 82.1, 79.6) | **2 / 2** |
| Unanswerable questions refused (cost in dollars, CEO, NIST budget, fine for ignoring a voluntary framework) | **4 / 4** |
| Citation pointed at a label page / right page retrieved | 11 / 15 · 12 / 15 |
| Answers withheld or repaired | 0 · 0 |
| Latency p50 / p95 | 1.7 s / 2.6 s |
| Ingestion | BERT 16 pages, 7 tables, 69 s · NIST 41 pages, 553 passages, **514 s** (free-tier paced) |

**Conditions that handicapped run 1** (so read 12/15 as a floor on that day's code, not a fair estimate): the daily free quota of `gemini-embedding-2` was exhausted by earlier testing, so run 1 used `gemini-embedding-001` but with `embedding-2`'s text format (a mismatch, fixed afterwards); chunking and column detection had the defects below.

**The three failures, and what they exposed (all found by documents I hadn't seen):**
1. **B5 and B9 (corpora and word counts; pre-training steps and batch size): the right chunk was never retrieved.** Dense search ranked the fact-bearing chunks 1st to 3rd, but `identifiers()` treated the hyphenated word “pre-train” as an identifier, ILIKE-matched about 15 arbitrary chunks, and gave them RRF weight 1.5, pushing the true answer out of the top 10. Any question with an ordinary hyphenated word was affected. Fixed (identifiers now need a digit or acronym-style capitals), with a regression test. The mechanism was confirmed by running the real retrieval before and after reading the evidence order; the **end-to-end re-measurement is blocked** (see below).
2. **N3 (tier range): the retrieved chunk ended “range from Partial …”.** The chunker compared every line's height to the *median* line, so on a document with much small table/footer text ordinary body lines looked like headings and every line became its own chunk: **400 of 553 NIST passages were under 120 characters**. Fixed by using the text-weighted body size: NIST now chunks to **93 passages (average 1,043 characters; 1 under 120)**, which also cuts free-tier indexing time roughly 6×. Regression tests added.
3. **Column order on the BERT paper.** A single page-spanning line (caption or title) made the gutter look occupied, so two-column pages were read interleaved. Fixed (spanning runs excluded from the gutter profile; tolerant gutter test); BERT is now detected as two-column on all 16 pages, the single-column Transformer paper and the W-9 are unchanged, and a new fixture reproduces the layout.

**Not re-measured after the fixes.** Both Gemini free-tier daily embedding quotas (`embedding-2` and `embedding-001`) are now exhausted (`provider_quota_exhausted`, reset in about 10 hours), so I could not re-ingest and re-ask. The fixes are verified by unit and regression tests and by direct measurement (chunk counts on four real PDFs; the identifier function), **not** by a second end-to-end score. A rerun of `scripts/eval-holdout.mjs` and `scripts/eval.mjs` after the quota resets is the first thing to do; after those fixes these documents are **no longer held out**.

**Label caveat.** N5 (“version and date”) passed on content but missed the citation-page check because the date appears in the footer of every page, not only page 1.

## Index benchmark (6,000 synthetic chunks, 12 documents; real app role under RLS)
Source of truth: [bench-retrieval.txt](bench-retrieval.txt). Every row below is copied from it. The "uses index" column is read from the EXPLAIN plan, not assumed. Production rows use default planner settings; diagnostic rows change planner settings on purpose and are **not** production behaviour.

| Case | Mode | Plan PostgreSQL chose | Index in plan | Rows | Execution |
|---|---|---|---|---|---|
| P1 exact filtered kNN, 3 versions (1,500 eligible), MATERIALIZED CTE | production | Limit → Seq Scan → Sort → CTE Scan | none | 40 of 40 | 14.4 ms |
| P2 ANN path, all 12 versions, iterative scan on, `ef_search=200` | production | Limit → Index Scan | `chunks_hnsw_idx` (**HNSW used**) | 40 of 40 | 7.0 ms |
| P3 ANN path, selective filter (1 of 12 versions) | production | Limit → Sort → Bitmap Heap Scan → Bitmap Index Scan | `chunks_version_idx` (btree; **HNSW not used**) | 40 of 40 | 2.3 ms |
| P4 `content ILIKE '%INV-100777%'` | production | Limit → Seq Scan | none (**trigram GIN not selected**) | 1 | 10.6 ms |
| P5 full-text OR query | production | Limit → Sort → Seq Scan | none (**tsvector GIN not selected**) | 40 | 6.4 ms |
| D1 HNSW isolated (sort, seq scan and bitmap scan disabled) | diagnostic | Limit → Index Scan | `chunks_hnsw_idx` | 40 of 40 | 5.1 ms |
| D2 HNSW forced, selective filter, `ef_search=40` | diagnostic | n/a (row counts) | n/a | **2 of 40 without** iterative scan, **40 of 40 with** it | n/a |
| D3 trigram, seq scan and plain index scans disabled, under RLS | diagnostic | Limit → Bitmap Heap Scan → Bitmap Index Scan | `chunks_ws_idx` (btree; **GIN not selected**) | 1 | 6.5 ms |
| D4 full-text, same settings, under RLS | diagnostic | Limit → Bitmap Heap Scan → Bitmap Index Scan | `chunks_ws_idx` (btree; **GIN not selected**) | 40 | 0.2 ms |
| D3b trigram without the RLS `workspace_id` predicate (table owner, seq scan disabled) | diagnostic | (see file) | `chunks_trgm_idx` (**GIN applicable: YES**) | 1 | 2.5 ms |
| D4b full-text without the RLS predicate (table owner, seq scan disabled) | diagnostic | (see file) | `chunks_tsv_idx` (**GIN applicable: YES**) | 40 | 3.0 ms |

**What this does and doesn't establish.**
- The HNSW index is used when the whole workspace is in scope (P2), and the planner correctly prefers the btree for a selective filter (P3). Without iterative scan, a forced HNSW scan on a selective filter returned only 2 of 40 rows (D2); with it, 40 of 40. That is the under-return the exact path and iterative scan exist to prevent.
- At 6,000 rows the planner prefers sequential scans for trigram and full-text (P4, P5). Under RLS, even with sequential and plain index scans disabled, it chose the `workspace_id` btree (D3, D4), because in a single-workspace benchmark that predicate matches every row. The GIN indexes are **applicable**, shown only when that predicate is removed (D3b, D4b). **Not shown:** that the GIN indexes win at production scale with many workspaces; that needs a larger multi-tenant dataset.
- Timings vary between runs on this laptop with other processes running; P1 measured 43.8 ms in an earlier run of the same script and 14.4 ms here. Treat them as order-of-magnitude.

**HNSW recall@10 vs exact, by `ef_search`** (diagnostic: planner forced onto HNSW; 20 random queries; random unit vectors, which have no cluster structure and are a worst case for ANN): **32.5% / 61.5% / 86.0% / 97.0%** at 40 / 100 / 200 / 400, averaging about 56 to 62 ms per query including transaction overhead. An earlier run gave 22% / 42% / 60% / 82%, so these figures move with the random data; read them as a shape (recall rises with `ef_search`), not a constant. This is **not** a claim about real-embedding recall or semantic accuracy. The default `HNSW_EF_SEARCH` is 200, and exact filtered search is used below 5,000 eligible chunks.

## Acceptance suite for the six user needs (`node scripts/eval-suite.mjs`)
Run 2026-12-12 against the live API: Groq `openai/gpt-oss-120b` (Gemini fallback on rate limits) with the second-pass judge on. **Retrieval ran in local keyword mode** because the Gemini free embedding quota was exhausted, so semantic retrieval is NOT measured here. Documents are generated by the script; the questions and patterns were written by the author.

Automatic score **19/21**, p50 1.3 s, p95 1.9 s. direct 2/2 · paraphrase 1/2 · near-miss 2/2 · table lookup 2/2 · table arithmetic 2/2 · refusal 3/3 · false premise 0/1 · prompt injection 1/1 · newer version 2/2 · other-account privacy 2/2 · deletion 2/2.
The two misses were correct answers rejected by the patterns ("a puppy would not be allowed"; "one cat is permitted … no mention of a requirement for two"). The puppy pattern was widened afterwards; the run was not repeated. Small set: it shows behaviour, not general accuracy.

Re-run after the backend review fixes (same day, same setup): **20/21**, p50 1.2 s, p95 1.9 s. The single miss is a correct refusal ("only states that one cat is permitted") that the false-premise pattern does not accept.
