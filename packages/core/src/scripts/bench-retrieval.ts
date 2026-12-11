// Local retrieval benchmark: exact filtered kNN vs HNSW (iterative scan), full-text, and pg_trgm identifier lookup.
// Seeds a TEMPORARY workspace with synthetic chunks (random unit vectors + templated text), runs EXPLAIN (ANALYZE, BUFFERS)
// through the real least-privilege app role under RLS, prints plan facts + timings, then deletes everything it created.
import pg from "pg";
import pgvector from "pgvector/pg";
import { randomBytes } from "node:crypto";
import { getPool, withTenantTx, closePool, dbCaps } from "../db/index.js";
import { signup } from "../auth.js";

const N = Number(process.env.BENCH_CHUNKS ?? 6000), DOCS = 12, per = Math.ceil(N / DOCS);
const unit = () => { const v = Array.from({ length: 768 }, () => Math.random() - 0.5); const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return v.map((x) => x / n); };
const words = "agreement party termination notice payment invoice clause schedule warranty liability indemnity renewal confidential governing amendment delivery acceptance fees penalty arbitration jurisdiction".split(" ");
const text = (i: number) => `Clause ${i % 97}.${i % 13} ${words[i % words.length]} ${words[(i * 7) % words.length]} shall apply to INV-${100000 + i} and reference ${words[(i * 3) % words.length]} obligations. ${words[(i * 5) % words.length]} terms are defined in Schedule ${i % 9}.`;
const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await owner.connect();
const u = await signup(`bench${Date.now()}@example.com`, "benchmark password long"); if (u === "exists") throw new Error("exists");
const ws = u.principal.workspaceId; const versions: string[] = [];
console.log(`pgvector ${(await dbCaps()).pgvector}; seeding ${N} chunks in ${DOCS} documents…`);
try {
  for (let d = 0; d < DOCS; d++) await withTenantTx(ws, async (tx) => {
    const doc = (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,generation,status) VALUES ($1,$2,$2,1,'ready') RETURNING id", [ws, `bench-${d}.pdf`])).rows[0].id;
    const ver = (await tx.query("INSERT INTO document_versions(workspace_id,document_id,version_no,generation,status,staging_key,object_key,original_filename,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,1,1,'ready','s','o','b.pdf',1,'x',now()) RETURNING id", [ws, doc])).rows[0].id; versions.push(ver);
    await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [doc, ver]);
    for (let i = 0; i < per; i += 500) {
      const n = Math.min(500, per - i); const vals: unknown[] = []; const ph: string[] = [];
      for (let k = 0; k < n; k++) { const g = d * per + i + k; vals.push(ws, doc, ver, g, "text", 1, 1, text(g), pgvector.toSql(unit()), "bench"); ph.push(`($${k * 10 + 1},$${k * 10 + 2},$${k * 10 + 3},$${k * 10 + 4},$${k * 10 + 5},$${k * 10 + 6},$${k * 10 + 7},$${k * 10 + 8},$${k * 10 + 9},$${k * 10 + 10})`); }
      await tx.query(`INSERT INTO document_chunks(workspace_id,document_id,version_id,ord,kind,page_start,page_end,content,embedding,embedding_model) VALUES ${ph.join(",")}`, vals);
    }
  });
  await owner.query("ANALYZE document_chunks");
  const qv = pgvector.toSql(unit());
  const explain = async (label: string, sql: string, params: unknown[], pre: string[] = []) => withTenantTx(ws, async (tx) => {
    for (const p of pre) await tx.query(p);
    const rows = (await tx.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params)).rows[0]["QUERY PLAN"][0];
    const nodes: string[] = []; const walk = (p: any) => { nodes.push(`${p["Node Type"]}${p["Index Name"] ? ":" + p["Index Name"] : ""}`); (p.Plans ?? []).forEach(walk); }; walk(rows.Plan);
    console.log(`\n[${label}]\n  execution ${rows["Execution Time"].toFixed(1)} ms · planning ${rows["Planning Time"].toFixed(1)} ms · shared hit ${rows.Plan["Shared Hit Blocks"]} read ${rows.Plan["Shared Read Blocks"]}\n  plan: ${[...new Set(nodes)].join(" → ")}`);
  });
  const subset = versions.slice(0, 3);   // 3 docs ≈ 1.5k chunks: the "exact" regime (<5,000 eligible)
  await explain(`EXACT filtered kNN, ${subset.length} versions (${per * subset.length} eligible chunks): MATERIALIZED CTE`,
    "WITH cand AS MATERIALIZED (SELECT id, embedding FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding IS NOT NULL AND embedding_model='bench') SELECT id, 1 - (embedding <=> $2::vector) AS sim FROM cand ORDER BY embedding <=> $2::vector LIMIT 40", [subset, qv]);
  await explain(`HNSW kNN, all ${versions.length} versions (${N} chunks) with hnsw.iterative_scan=strict_order`,
    "SELECT id, 1 - (embedding <=> $2::vector) AS sim FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding_model='bench' ORDER BY embedding <=> $2::vector LIMIT 40", [versions, qv], ["SET LOCAL hnsw.iterative_scan = strict_order", "SET LOCAL hnsw.ef_search = 100"]);
  await explain(`HNSW kNN, SELECTIVE filter (1 of ${versions.length} versions) with iterative scan: must still return 40 rows`,
    "SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding_model='bench' ORDER BY embedding <=> $2::vector LIMIT 40", [[versions[0]], qv], ["SET LOCAL hnsw.iterative_scan = strict_order", "SET LOCAL hnsw.ef_search = 100"]);
  const sel = await withTenantTx(ws, async (tx) => { await tx.query("SET LOCAL hnsw.ef_search = 40"); return (await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding_model='bench' ORDER BY embedding <=> $2::vector LIMIT 40", [[versions[0]], qv])).rowCount; });
  console.log(`  WITHOUT iterative scan, selective filter returns ${sel}/40 rows (the under-return the exact path and iterative scan exist to avoid)`);
  await explain("pg_trgm identifier lookup, planner default (small table: seq scan is cheaper)", "SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content ILIKE '%INV-100777%' LIMIT 15", [versions]);
  await explain("pg_trgm identifier lookup, enable_seqscan=off (proves the GIN trigram index applies)", "SELECT id FROM document_chunks WHERE content ILIKE '%INV-100777%' LIMIT 15", [], ["SET LOCAL enable_seqscan = off"]);
  await explain("full-text, enable_seqscan=off (proves the GIN tsvector index applies)", "SELECT id FROM document_chunks WHERE content_tsv @@ to_tsquery('simple', $1) LIMIT 40", ["'indemnity' | 'arbitration'"], ["SET LOCAL enable_seqscan = off"]);
  await explain("full-text (OR query), planner default", "SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content_tsv @@ to_tsquery('simple', $2) ORDER BY ts_rank_cd(content_tsv, to_tsquery('simple', $2)) DESC LIMIT 40", [versions, "'indemnity' | 'arbitration' | 'warranty'"]);
  // recall of HNSW (iterative) vs exact over 20 random queries on the full set, by ef_search
  const qs = Array.from({ length: 20 }, () => pgvector.toSql(unit())); const exact: string[][] = [];
  for (const q of qs) exact.push(await withTenantTx(ws, async (tx) => (await tx.query("WITH c AS MATERIALIZED (SELECT id, embedding FROM document_chunks WHERE version_id = ANY($1::uuid[])) SELECT id FROM c ORDER BY embedding <=> $2::vector LIMIT 10", [versions, q])).rows.map((x) => x.id)));
  for (const ef of [40, 100, 200, 400]) { let hit = 0, ms = 0; for (const [i, q] of qs.entries()) { const t0 = performance.now(); const an = await withTenantTx(ws, async (tx) => { await tx.query("SET LOCAL hnsw.iterative_scan = strict_order"); await tx.query(`SET LOCAL hnsw.ef_search = ${ef}`); await tx.query("SET LOCAL enable_sort = off"); await tx.query("SET LOCAL enable_seqscan = off"); await tx.query("SET LOCAL enable_bitmapscan = off"); return (await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) ORDER BY embedding <=> $2::vector LIMIT 10", [versions, q])).rows.map((x) => x.id); }); ms += performance.now() - t0; hit += an.filter((x) => exact[i]!.includes(x)).length; }
    console.log(`HNSW ef_search=${ef}: recall@10 vs exact ${((100 * hit) / (qs.length * 10)).toFixed(1)}%  ·  avg ${(ms / qs.length).toFixed(1)} ms/query (incl. tx overhead)`); }
  console.log("(planner forced onto the HNSW index so this measures HNSW itself, not a plan flip to exact sort; random 768-d vectors have no cluster structure, so this is a worst case for ANN; real embeddings recall better, which is why exact search is the default below the threshold)");
} finally {
  await owner.query("DELETE FROM document_chunks WHERE workspace_id=$1", [ws]); await owner.query("UPDATE documents SET current_version_id=NULL WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM document_versions WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM documents WHERE workspace_id=$1", [ws]);
  await owner.query("DELETE FROM usage_events WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE workspace_id=$1)", [ws]); await owner.query("DELETE FROM users WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM workspaces WHERE id=$1", [ws]);
  await owner.end(); await closePool(); console.log("\nbenchmark workspace removed");
}
void getPool; void randomBytes;
