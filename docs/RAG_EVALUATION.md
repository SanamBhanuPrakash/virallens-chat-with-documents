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

## What this does *not* show
- n=26, written by the same author as the pipeline; correctness is a regex on the answer text, not human grading. Treat 21/21 as “no known failure on this set”, not as accuracy on arbitrary documents.
- Claim support is **provenance and grounding**, not entailment: numbers must match and the cited passage must contain or be semantically near the claim, but a subtly wrong paraphrase could still pass. The semantic-rescue threshold (cosine ≥ 0.5) is uncalibrated beyond this set.
- OCR was checked on one clean synthetic page; messy scans are untested.
- Table extraction on real PDFs: after adding a precision gate the Transformer paper yields 2 detected tables (it had 14 false ones before) but **misses the multi-row-header BLEU table**; its numbers remain searchable as prose, and the questions about them were answered. The W-9's checkboxes and boxes are not tables.
- Latency excludes network distance to a hosted database.

## Index benchmark (6,000 synthetic chunks, 12 documents, real app role under RLS)
| Query | Plan | Time |
|---|---|---|
| Exact filtered kNN, 3 versions (1,500 eligible) via MATERIALIZED CTE | CTE scan + sort | 13 ms |
| HNSW, all 12 versions, `hnsw.iterative_scan = strict_order` | `chunks_hnsw_idx` | 5 ms |
| Trigram `ILIKE '%INV-100777%'` | seq scan by default (small table); **index applies when seq scan is disabled** | 9 ms / 6 ms |
| Full-text OR query | seq scan by default; GIN applies when forced | 6 ms / 0.1 ms |

HNSW recall@10 vs exact, on **random** vectors (a worst case: no cluster structure), planner forced onto the index: **22% / 42% / 60% / 82%** at `ef_search` 40 / 100 / 200 / 400. The earlier default of 100 was too low, so `HNSW_EF_SEARCH` now defaults to 200 and is configurable. This is why exact filtered search is the default below 5,000 eligible chunks. An earlier run of the same script showed recall jumping between 40% and 100% because the planner flipped between an exact sort and HNSW depending on `ef_search`; the numbers above are from the run that fixes the plan. Not measured: HNSW on real embeddings at scale; the 5,000 threshold is a starting policy.
