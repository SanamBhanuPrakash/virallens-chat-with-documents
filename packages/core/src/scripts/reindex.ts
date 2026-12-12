// Controlled re-embedding after an embedding-model change. Retrieval only ever compares vectors from the CURRENT model,
// so un-migrated chunks are invisible to dense search (never mixed) until this finishes. Safe to re-run; resumes where it stopped.
import { getPool, withTenantTx, closePool } from "../db/index.js";
import { embed, embeddingModel, docEmbedInput } from "../llm/index.js";
import { settleKeywordOnly } from "../ingest.js";
import pgvector from "pgvector/pg";

const model = embeddingModel(); let total = 0;
// REINDEX_EMAIL=someone@example.com limits the run to one account (free embedding tiers have small daily quotas).
const only = process.env.REINDEX_EMAIL;
const wss = (only ? await getPool().query("SELECT workspace_id AS id FROM users WHERE email=$1", [only]) : await getPool().query("SELECT id FROM workspaces")).rows as { id: string }[];
for (const w of wss) {
  for (;;) {
    const rows = await withTenantTx(w.id, async (tx) => (await tx.query(
      `SELECT c.id, c.content, c.section, d.display_name FROM document_chunks c JOIN documents d ON d.id=c.document_id
        WHERE c.embedding_model IS DISTINCT FROM $1 AND d.deleted_at IS NULL ORDER BY (c.version_id = d.current_version_id) DESC, c.id LIMIT 64`, [model])).rows);
    if (!rows.length) break;
    const vecs = await embed(rows.map((r) => docEmbedInput(r.display_name, r.section, r.content)), "doc");
    await withTenantTx(w.id, async (tx) => { for (const [i, r] of rows.entries()) await tx.query("UPDATE document_chunks SET embedding=$2, embedding_model=$3 WHERE id=$1", [r.id, pgvector.toSql(vecs[i]!), model]); });
    total += rows.length; console.log(`workspace ${w.id.slice(0, 8)}: re-embedded ${total} chunks with ${model}`);
    await settleKeywordOnly(w.id, model);   // per batch: a quota that runs out later keeps what is already done
  }
  await settleKeywordOnly(w.id, model);
}
console.log(`done: ${total} chunks now on ${model}`); await closePool();
