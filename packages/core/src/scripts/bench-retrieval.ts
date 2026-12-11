// Retrieval benchmark on a TEMPORARY workspace (synthetic chunks, random unit vectors), through the real least-privilege app role under RLS.
// Every case reports: intent · mode · settings · the plan PostgreSQL actually chose · whether a named index was in that plan ·
// rows actually returned · execution time. Indexes are never claimed from the SQL text: the verdict is read from EXPLAIN output.
// Two kinds of case, never mixed:
//   PRODUCTION  default planner settings, exactly the queries the application issues.
//   DIAGNOSTIC  planner settings changed on purpose to test whether an index is APPLICABLE or to isolate HNSW itself. Not production behaviour.
import pg from "pg";
import pgvector from "pgvector/pg";
import { withTenantTx, closePool, dbCaps } from "../db/index.js";
import { signup } from "../auth.js";
import { config } from "../config.js";

const N = Number(process.env.BENCH_CHUNKS ?? 6000), DOCS = 12, per = Math.ceil(N / DOCS);
const unit = () => { const v = Array.from({ length: 768 }, () => Math.random() - 0.5); const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return v.map((x) => x / n); };
const words = "agreement party termination notice payment invoice clause schedule warranty liability indemnity renewal confidential governing amendment delivery acceptance fees penalty arbitration jurisdiction".split(" ");
const text = (i: number) => `Clause ${i % 97}.${i % 13} ${words[i % words.length]} ${words[(i * 7) % words.length]} shall apply to INV-${100000 + i} and reference ${words[(i * 3) % words.length]} obligations. ${words[(i * 5) % words.length]} terms are defined in Schedule ${i % 9}.`;
const owner = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_OWNER_URL }); await owner.connect();
const u = await signup(`bench${Date.now()}@example.com`, "benchmark password long"); if (u === "exists") throw new Error("exists");
const ws = u.principal.workspaceId; const versions: string[] = [];
const ef = Math.max(10, Math.min(1000, Math.floor(config().HNSW_EF_SEARCH)));
console.log(`# ViralLens retrieval benchmark  ·  ${new Date().toISOString()}`);
console.log(`pgvector ${(await dbCaps()).pgvector}  ·  ${N} synthetic chunks in ${DOCS} documents (random unit vectors; templated text)  ·  production hnsw.ef_search = ${ef}`);
console.log(`Verdict lines are computed from the EXPLAIN plan. "PRODUCTION" = default planner; "DIAGNOSTIC" = planner settings changed to test index applicability.\n`);

type Plan = { nodes: string[]; indexes: string[]; rows: number; ms: number; hit: number };
async function run(sql: string, params: unknown[], settings: string[], asOwner = false): Promise<Plan> {
  if (asOwner) {   // table owner is a superuser here, so RLS (and its workspace_id predicate) is bypassed: isolates the content indexes
    await owner.query("BEGIN"); for (const x of settings) await owner.query(`SET LOCAL ${x}`);
    const j = (await owner.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params)).rows[0]["QUERY PLAN"][0]; await owner.query("COMMIT");
    const nodes: string[] = [], indexes: string[] = []; const walk = (p: any) => { nodes.push(p["Node Type"]); if (p["Index Name"]) indexes.push(p["Index Name"]); (p.Plans ?? []).forEach(walk); }; walk(j.Plan);
    return { nodes, indexes: [...new Set(indexes)], rows: j.Plan["Actual Rows"], ms: j["Execution Time"], hit: j.Plan["Shared Hit Blocks"] };
  }
  return withTenantTx(ws, async (tx) => {
    for (const s of settings) await tx.query(`SET LOCAL ${s}`);
    const j = (await tx.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, params)).rows[0]["QUERY PLAN"][0];
    const nodes: string[] = [], indexes: string[] = [];
    const walk = (p: any) => { nodes.push(p["Node Type"]); if (p["Index Name"]) indexes.push(p["Index Name"]); (p.Plans ?? []).forEach(walk); }; walk(j.Plan);
    return { nodes, indexes: [...new Set(indexes)], rows: j.Plan["Actual Rows"], ms: j["Execution Time"], hit: j.Plan["Shared Hit Blocks"] };
  });
}
const rowsReturned = (sql: string, params: unknown[], settings: string[]) => withTenantTx(ws, async (tx) => { for (const s of settings) await tx.query(`SET LOCAL ${s}`); return (await tx.query(sql, params)).rowCount ?? 0; });
async function report(id: string, kind: "PRODUCTION" | "DIAGNOSTIC", intent: string, sql: string, params: unknown[], settings: string[], expectIndex?: { name: string; label: string }, expectRows?: number, asOwner = false) {
  const p = await run(sql, params, settings, asOwner);
  console.log(`[${id}] ${kind}: ${intent}`);
  console.log(`  role: ${asOwner ? "table owner (superuser: RLS bypassed, no workspace_id predicate)" : "vl_app under RLS"}  ·  settings: ${settings.length ? settings.join("; ") : "(defaults)"}`);
  console.log(`  plan: ${p.nodes.join(" → ")}  ·  indexes in plan: ${p.indexes.length ? p.indexes.join(", ") : "none"}`);
  if (expectIndex) console.log(`  uses ${expectIndex.label} (${expectIndex.name}): ${p.indexes.includes(expectIndex.name) ? "YES" : "NO"}`);
  console.log(`  rows returned: ${p.rows}${expectRows !== undefined ? ` of ${expectRows} requested` : ""}  ·  execution ${p.ms.toFixed(1)} ms  ·  shared buffers hit ${p.hit}\n`);
  return p;
}

try {
  console.log(`Seeding…`);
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
  const idx = (await owner.query("SELECT indexname, indexdef FROM pg_indexes WHERE tablename='document_chunks' ORDER BY indexname")).rows;
  console.log("Index definitions on document_chunks:\n" + idx.map((r) => `  ${r.indexname}: ${String(r.indexdef).replace(/^CREATE (UNIQUE )?INDEX \S+ ON public\.document_chunks /, "")}`).join("\n") + "\n");

  const qv = pgvector.toSql(unit()); const subset = versions.slice(0, 3); const one = [versions[0]];
  const ann = (list: (string | undefined)[]) => ["SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding_model='bench' ORDER BY embedding <=> $2::vector LIMIT 40", [list, qv] as unknown[]] as const;
  const annSettings = ["hnsw.iterative_scan = strict_order", `hnsw.ef_search = ${ef}`];

  console.log("════ PRODUCTION (default planner; the queries the app issues) ════\n");
  await report("P1", "PRODUCTION", `exact filtered kNN, ${subset.length} versions (${per * subset.length} eligible chunks): MATERIALIZED CTE as in retrieve.ts`,
    "WITH cand AS MATERIALIZED (SELECT id, embedding FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding IS NOT NULL AND embedding_model='bench') SELECT id, 1 - (embedding <=> $2::vector) AS sim FROM cand ORDER BY embedding <=> $2::vector LIMIT 40", [subset, qv], [], { name: "chunks_hnsw_idx", label: "HNSW" }, 40);
  await report("P2", "PRODUCTION", `ANN path as issued above the threshold: all ${versions.length} versions (${N} chunks), iterative scan on`, ann(versions)[0], [...ann(versions)[1]], annSettings, { name: "chunks_hnsw_idx", label: "HNSW" }, 40);
  await report("P3", "PRODUCTION", `ANN path, SELECTIVE filter (1 of ${versions.length} versions, ${per} chunks), iterative scan on`, ann(one)[0], [...ann(one)[1]], annSettings, { name: "chunks_hnsw_idx", label: "HNSW" }, 40);
  await report("P4", "PRODUCTION", "identifier lookup: content ILIKE '%INV-100777%' (trigram-compatible predicate)", "SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content ILIKE '%INV-100777%' LIMIT 15", [versions], [], { name: "chunks_trgm_idx", label: "pg_trgm GIN" });
  await report("P5", "PRODUCTION", "full-text OR query on the indexed tsvector column", "SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content_tsv @@ to_tsquery('simple', $2) ORDER BY ts_rank_cd(content_tsv, to_tsquery('simple', $2)) DESC LIMIT 40", [versions, "'indemnity' | 'arbitration' | 'warranty'"], [], { name: "chunks_tsv_idx", label: "tsvector GIN" });

  console.log("════ DIAGNOSTIC (planner settings changed to test applicability; NOT production behaviour) ════\n");
  await report("D1", "DIAGNOSTIC", `HNSW isolated: same query as P2 with sort/seqscan/bitmapscan disabled so only the HNSW index can satisfy ORDER BY`, ann(versions)[0], [...ann(versions)[1]], [...annSettings, "enable_sort = off", "enable_seqscan = off", "enable_bitmapscan = off"], { name: "chunks_hnsw_idx", label: "HNSW" }, 40);
  const noIter = await rowsReturned(ann(one)[0], [...ann(one)[1]], ["hnsw.iterative_scan = off", "hnsw.ef_search = 40", "enable_sort = off", "enable_seqscan = off", "enable_bitmapscan = off"]);
  const iter = await rowsReturned(ann(one)[0], [...ann(one)[1]], ["hnsw.iterative_scan = strict_order", "hnsw.ef_search = 40", "enable_sort = off", "enable_seqscan = off", "enable_bitmapscan = off"]);
  console.log(`[D2] DIAGNOSTIC: HNSW forced + selective filter (1 of ${versions.length} versions), ef_search=40: rows actually returned`);
  console.log(`  without iterative scan: ${noIter} of 40  ·  with iterative scan (strict_order): ${iter} of 40`);
  console.log(`  ${noIter < 40 ? "iterative scan prevented an under-return here" : "no under-return occurred in this run (all 40 returned either way)"}\n`);
  await report("D3", "DIAGNOSTIC", "trigram applicability: plain index scans and seq scan disabled so only a bitmap scan over a GIN index can serve the ILIKE", "SELECT id FROM document_chunks WHERE content ILIKE '%INV-100777%' LIMIT 15", [], ["enable_seqscan = off", "enable_indexscan = off"], { name: "chunks_trgm_idx", label: "pg_trgm GIN" });
  await report("D4", "DIAGNOSTIC", "full-text applicability: plain index scans and seq scan disabled so only a bitmap scan over the GIN tsvector index can serve @@", "SELECT id FROM document_chunks WHERE content_tsv @@ to_tsquery('simple', $1) LIMIT 40", ["'indemnity' | 'arbitration'"], ["enable_seqscan = off", "enable_indexscan = off"], { name: "chunks_tsv_idx", label: "tsvector GIN" });

  await report("D3b", "DIAGNOSTIC", "trigram applicability WITHOUT the RLS workspace_id predicate: seq scan disabled", "SELECT id FROM document_chunks WHERE content ILIKE '%INV-100777%' LIMIT 15", [], ["enable_seqscan = off"], { name: "chunks_trgm_idx", label: "pg_trgm GIN" }, undefined, true);
  await report("D4b", "DIAGNOSTIC", "full-text applicability WITHOUT the RLS workspace_id predicate: seq scan disabled", "SELECT id FROM document_chunks WHERE content_tsv @@ to_tsquery('simple', $1) LIMIT 40", ["'indemnity' | 'arbitration'"], ["enable_seqscan = off"], { name: "chunks_tsv_idx", label: "tsvector GIN" }, undefined, true);
  console.log("════ DIAGNOSTIC: HNSW recall@10 vs exact, by ef_search (planner forced onto HNSW; random vectors = worst case for ANN) ════\n");
  const qs = Array.from({ length: 20 }, () => pgvector.toSql(unit())); const exact: string[][] = [];
  for (const q of qs) exact.push(await withTenantTx(ws, async (tx) => (await tx.query("WITH c AS MATERIALIZED (SELECT id, embedding FROM document_chunks WHERE version_id = ANY($1::uuid[])) SELECT id FROM c ORDER BY embedding <=> $2::vector LIMIT 10", [versions, q])).rows.map((x) => x.id)));
  for (const e of [40, 100, 200, 400]) {
    let hit = 0, ms = 0;
    for (const [i, q] of qs.entries()) {
      const t0 = performance.now();
      const got = await withTenantTx(ws, async (tx) => { for (const s of ["hnsw.iterative_scan = strict_order", `hnsw.ef_search = ${e}`, "enable_sort = off", "enable_seqscan = off", "enable_bitmapscan = off"]) await tx.query(`SET LOCAL ${s}`); return (await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) ORDER BY embedding <=> $2::vector LIMIT 10", [versions, q])).rows.map((x) => x.id); });
      ms += performance.now() - t0; hit += got.filter((x) => exact[i]!.includes(x)).length;
    }
    console.log(`  ef_search=${e}: recall@10 ${((100 * hit) / (qs.length * 10)).toFixed(1)}%  ·  average ${(ms / qs.length).toFixed(1)} ms per query including transaction overhead`);
  }
  console.log("\nThese recall numbers are for random vectors with no cluster structure. They are not a claim about real-embedding recall.");
} finally {
  await owner.query("DELETE FROM document_chunks WHERE workspace_id=$1", [ws]); await owner.query("UPDATE documents SET current_version_id=NULL WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM document_versions WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM documents WHERE workspace_id=$1", [ws]);
  await owner.query("DELETE FROM usage_events WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE workspace_id=$1)", [ws]); await owner.query("DELETE FROM users WHERE workspace_id=$1", [ws]); await owner.query("DELETE FROM workspaces WHERE id=$1", [ws]);
  await owner.end(); await closePool(); console.log("\nbenchmark workspace removed");
}
