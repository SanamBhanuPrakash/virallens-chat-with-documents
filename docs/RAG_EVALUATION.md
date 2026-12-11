# Retrieval evaluation (measured, small, and labelled as such)

Run: `node scripts/eval.mjs` against a live stack. Output saved by the script to `tmp/eval.json` (not committed).

**What this measures.** Hybrid retrieval and abstention plumbing on a tiny synthetic corpus (4 documents, 5 versions: a two-page contract with v1→v2 changed facts, a two-page report with a table that spans pages and a two-column page, a hostile PDF with hidden text, a TXT policy). 11 answerable questions with the expected document and page, 3 unanswerable. **Environment:** localhost, Postgres 17 + pgvector 1.0.0, `EMBEDDING_PROVIDER=local` (hashed keywords, *not* semantic) and `LLM_PROVIDER=mock` (extractive).

| Metric | Result |
|---|---|
| Recall@3 / @5 / @10 (expected doc+page among evidence) | 11/11 (1.00) at all K |
| MRR | 1.00 |
| Abstention on 3 unanswerable questions | 3/3 (mock model; says nothing about a real model) |
| Stale-version evidence after v2 accepted | 0 of 9 retrieved chunks from the old version |
| Cross-user evidence (second account, same 11 questions) | 0 |
| Retrieval-inclusive latency, p50 / p95 | 101 ms / 179 ms (n=11, localhost, no network LLM) |

**Limitations.** The corpus is tiny and written by the same author as the pipeline, so Recall≈1.0 is expected and **must not be read as accuracy on unseen documents**. Dense retrieval here is a keyword hash, so this exercises FTS/identifier/RRF paths, not semantic recall. Answer correctness, claim support, table/numeric accuracy and OCR accuracy are **not measured** (need a real provider and human-labelled data). The latency number excludes a real LLM and embedding call. The HNSW path (>5,000 chunks) was not benchmarked.

**Next (in order):** run with a real embedding+LLM provider; add 30–50 unseen documents with human-labelled answers; measure citation precision and answer correctness; benchmark exact vs HNSW with `EXPLAIN (ANALYZE, BUFFERS)` on the managed database.
