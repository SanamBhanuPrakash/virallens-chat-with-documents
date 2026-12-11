# Where the AI was wrong, and how it was caught

Kept honest: these are real defects from this build, found by running things, not by reading code.

1. **Two-column prose read as a table.** The first extractor grouped text by baseline across the whole page, so a two-column page produced "rows" of two long sentences and the table detector accepted them. Caught by printing extraction output for a generated fixture (`fixtures/report.pdf`) instead of trusting the algorithm. Fix: find the gutter from *prose-like* runs only, order by column bands, then detect tables. Pinned by `packages/core/test/extract.test.ts`.
2. **Hidden `Tr=3` text was still indexed.** The first version only *flagged* invisible text. The probe showed the injected "ignore all previous instructions" line in the page text. Fix: map invisible operator strings to text runs and exclude them when no raster layer sits behind them (a legitimate OCR layer is kept). White-fill text is flagged, not removed (a dark background can't be ruled out), which is a documented residual risk.
3. **Presigned PUT rejected.** The AWS SDK *hoisted* `x-amz-checksum-sha256` into the query string while the browser also sent it as a header, so storage answered `headers present which were not signed`. Caught by an end-to-end upload, not a unit test. Fix: `unhoistableHeaders`, so the checksum is a signed header.
4. **SSE parser broke on CRLF split across chunks.** A trailing `\r` was treated as a full line break, and the next `\n` closed the event early. Found by a test that replays one stream at every chunk size. Fix: wait for the next byte when a chunk ends in `\r`.
5. **MinIO image no longer exists.** The plan assumed `minio/minio` for local S3; Docker Hub and quay both refuse it now. Switched local dev to RustFS (S3 API) and moved bucket/CORS setup into an S3-API script that also works against R2.
6. **pdf.js bundled by webpack crashed in the browser** (`Object.defineProperty called on non-object`). Fix: serve pdf.js as a static, unbundled asset.
7. **Readiness probe needed a grant** the least-privilege role didn't have; found when `/readyz` returned 500 against the real app role (the owner role would have hidden it).
