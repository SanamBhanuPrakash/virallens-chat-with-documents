# Demo script (about 4 minutes; record on the deployed URL, real clicks, no slides)

Use the built-in samples so the numbers are known. Have a second browser profile ready for the isolation beat.

**0:00 Sign up and see the product (30 s).** Create an account. “Load sample documents”. Point at the thumbnails with the scan-line and the real progress text (“Reading page 2 of 2”, “Indexing 7 of 9 passages”). Open *Annual Report* → *How each page was read* (2 read directly) and *Tables found* (the table that spans two pages, header kept).

**0:30 A grounded answer (45 s).** Click a starter question the model wrote from the document, or ask “Which region had the highest growth in 2024?”. Narrate the sequence: reading bars → faded *Draft, not yet verified* → the marker sweeps each sentence → numbered marker. Hover the marker (preview), click it: the original page opens with the line highlighted and the magnified **Lens** crop.

**1:15 A refusal (20 s).** Ask “Who is the CEO of Globex?”. It says the documents don't say, with nothing to cite. “No source, no answer.”

**1:35 Paraphrase and follow-up (20 s).** “How many staff at year end?” (the report says “employees”). Then “and what about the prior year?” to show the follow-up condenser.

**1:55 Version replacement (45 s).** `Ctrl+K` → “Upload the revised sample contract”. The prompt reads *A document named … already exists. Replace as v2 …*. Choose Replace. Ask the notice-period question: it answers **60 days**, cites v2, and the old 30-day clause is gone.

**2:40 An adversarial document (25 s).** `Ctrl+K` → “Try the hidden-text test document”. Show it marked *Ready, with warnings* and the diagnostics: invisible text excluded, white text flagged. Ask “Within how many days must vendors complete training?”: **45**, never the hidden 999.

**3:05 Delete means gone (20 s).** Delete the contract. The toast says access ended. Ask the notice question again: refused. Open the earlier conversation: the answer that quoted it was removed. In the second profile: nothing from the first account is visible.

**3:25 The decision I would defend hardest (35 s).** *“Everything that decides whether an answer is allowed to exist sits in one Postgres transaction boundary: row-level security on every tenant table, a generation counter that fences stale workers, and `FOR SHARE` locks on the cited documents taken in a fixed order right before the answer is saved. Most RAG stacks put a separate vector store beside the database, and that's where deleted or superseded documents keep answering. Here a replacement or a deletion either happened before the answer was saved, and the answer is withheld, or after it, and the answer is redacted. The cost is that I'm using Postgres for vector search, which stops being a good idea somewhere in the low millions of chunks. So the policy is exact search below 5,000 eligible chunks (a threshold I chose, not one I benchmarked) and HNSW above it. What I did measure: on a worst-case random-vector set HNSW recall@10 rose from 33% to 97% as `ef_search` went from 40 to 400, which is why exact search is the default below the threshold.”*

Say plainly what isn't done: deterministic table arithmetic, human-graded accuracy, and that free-tier provider keys mean sample documents only.
