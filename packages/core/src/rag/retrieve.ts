import { config } from "../config.js";
import { dbCaps, type Tx } from "../db/index.js";

export type Scope = { type: "all" } | { type: "collection"; id: string } | { type: "documents"; ids: string[] };
export type Evidence = { eid: string; chunkId: string; documentId: string; versionId: string; docName: string; versionNo: number; pageStart: number; pageEnd: number; section: string | null; kind: string; content: string; bbox: unknown; partialCoverage: boolean };
export type Snapshot = { overview?: boolean; nameMatched?: string[]; fuzzy?: boolean; pending: string[]; versions: { documentId: string; versionId: string; docName: string; versionNo: number; unreadablePages: number }[]; evidence: Evidence[]; mode: "exact" | "hnsw"; eligibleChunks: number; lexicalHits: number; identHits: number; bestSim: number; keywordOnly?: number };

const STOP = new Set("the a an and or of to in on for with is are was were be been what which who whom whose when where why how does do did can could should would about this that these those from by at as it its into than then there their they them has have had not no any all each per".split(" "));
export const terms = (q: string) => [...new Set((q.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}][\p{L}\p{N}_-]*/gu) ?? []).filter((t) => t.length >= 2 && !STOP.has(t)))].slice(0, 24);
/** Identifier-like tokens: contain a digit, or -/./_ between alphanumerics, or are quoted. */
/** An identifier has a digit (7.3, INV-2041, §4.2) or acronym-style capitals (ABC-DEF). A plain hyphenated word ("pre-train", "state-of-the-art") is ordinary prose:
 *  treating it as an ID ILIKE-matches most of a document and swamps the ranking (found on an unseen paper). */
export const isIdentifierLike = (t: string) => /\d/.test(t) || /[A-Z]{2,}/.test(t);
export function identifiers(q: string): string[] {
  const ids = new Set<string>();
  for (const m of q.matchAll(/"([^"]{2,60})"/g)) ids.add(m[1]!.trim());
  for (const m of q.matchAll(/[\p{L}\p{N}§#][\p{L}\p{N}§#]*(?:[-./_][\p{L}\p{N}]+)+|\b[A-Za-z]*\d[\p{L}\p{N}]*\b/gu)) if (isIdentifierLike(m[0])) ids.add(m[0]);
  return [...ids].slice(0, 6);
}
const NAME_STOP = new Set("pdf docx pptx xlsx txt md csv html file document doc final copy new version draft the and for".split(" "));
/** Tokens of a file name: "PROJECT_PLAN.md" / "AnnualReport2024.pdf" → project, plan / annual, report, 2024. */
export const nameTokens = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2").replace(/(\d)([A-Za-z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !NAME_STOP.has(t));
const lev1 = (a: string, b: string) => { if (Math.abs(a.length - b.length) > 1) return false; let i = 0, j = 0, e = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; } } return e + (a.length - i) + (b.length - j) <= 1; };
/** Does the question refer to this document by (part of) its name? Prefix/stem and one-typo tolerant: "project" and "projct" both match PROJECT_PLAN.md. */
export function namedIn(question: string, docName: string): boolean {
  const qs = terms(question).filter((t) => !NAME_STOP.has(t)); const ns = nameTokens(docName);
  return qs.some((q) => ns.some((n) => (q.length >= 4 && n.length >= 4 && (n.startsWith(q.slice(0, Math.max(4, q.length - 2))) || q.startsWith(n.slice(0, Math.max(4, n.length - 2))))) || (q.length >= 5 && n.length >= 5 && lev1(q, n))));
}
export const OVERVIEW_RE = /\b(summari[sz]e|summary|overview|explain|describe|tell me about|talk me through|key points|main points|outline|gist|walk me through|what(?:'s| is) (?:this|that|it)\b|what does (?:this|it) (?:say|cover|contain))/i;
export function rrf(lists: { id: string; w?: number }[][], k = 60): Map<string, number> {
  const s = new Map<string, number>();
  for (const l of lists) l.forEach((x, i) => s.set(x.id, (s.get(x.id) ?? 0) + (x.w ?? 1) / (k + i + 1)));
  return s;
}
/** Per-document diversity cap so one long PDF cannot crowd out another. No cap with a single document in scope. */
export function diversify<T extends { documentId: string }>(ranked: T[], limit: number, docCount: number): T[] {
  const cap = docCount <= 1 ? limit : Math.max(3, Math.ceil(limit * 0.6)); const per = new Map<string, number>(); const out: T[] = [];
  for (const r of ranked) { const n = per.get(r.documentId) ?? 0; if (n >= cap) continue; per.set(r.documentId, n + 1); out.push(r); if (out.length >= limit) break; }
  return out;
}

/** pgvector stores float32, so 15 significant digits per value are wasted bytes, and they doubled the query parameter to ~15 KB (measured:
 *  a ~40 ms stall per query once the request passes ~16 KB on a Docker-forwarded connection). Six decimals move a cosine by under 1e-5. */
export const compactVector = (v: number[]): string => `[${v.map((x) => +x.toFixed(6)).join(",")}]`;

/** `queryVec` is null when the question could not be embedded: ranking is then by words alone. Passages without a vector of `model`
 *  (ingested while embeddings were unavailable, or not yet re-indexed) are never compared to it, but stay eligible by words. */
export async function retrieve(tx: Tx, question: string, queryVec: number[] | null, scope: Scope, limit = 10, model?: string): Promise<Snapshot> {
  const params: unknown[] = [];
  let scopeSql = "";
  if (scope.type === "collection") { params.push(scope.id); scopeSql = `AND d.collection_id = $${params.length}`; }
  if (scope.type === "documents") { params.push(scope.ids); scopeSql = `AND d.id = ANY($${params.length}::uuid[])`; }
  const el = await tx.query(
    `SELECT d.id AS document_id, d.display_name, v.id AS version_id, v.version_no,
            (SELECT count(*) FROM document_pages p WHERE p.version_id=v.id AND p.mode='unreadable')::int AS unreadable
       FROM documents d JOIN document_versions v ON v.id = d.current_version_id
      WHERE d.deleted_at IS NULL AND v.status IN ('ready','ready_with_warnings') ${scopeSql}`, params);
  const versions = el.rows.map((r) => ({ documentId: r.document_id, versionId: r.version_id, docName: r.display_name, versionNo: r.version_no, unreadablePages: r.unreadable }));
  const pend = await tx.query(`SELECT d.display_name FROM documents d WHERE d.deleted_at IS NULL AND d.status = 'processing' AND d.current_version_id IS NOT NULL ${scopeSql}`, params);
  const pending = pend.rows.map((x) => x.display_name as string);
  const empty: Snapshot = { pending, versions, evidence: [], mode: "exact", eligibleChunks: 0, lexicalHits: 0, identHits: 0, bestSim: 0 };
  if (!versions.length) return empty;
  const vids = versions.map((v) => v.versionId);
  const mclause = model ? " AND embedding_model = $3" : ""; const mp = model ? [model] : [];
  // every eligible passage counts, with or without a vector
  const counted = (await tx.query(`SELECT count(*) n, count(*) FILTER (WHERE embedding IS NULL${model ? " OR embedding_model IS DISTINCT FROM $2" : ""}) u FROM document_chunks WHERE version_id = ANY($1::uuid[])`, [vids, ...mp])).rows[0];
  const total = Number(counted.n), unembedded = Number(counted.u);
  if (!total) return empty;

  const vec = queryVec ? compactVector(queryVec) : null;
  const exact = total < config().EXACT_SEARCH_CHUNK_THRESHOLD;
  let dense: { rows: { id: string; sim?: number }[] } = { rows: [] };
  if (vec && exact) {
    // MATERIALIZED CTE forbids index use for the ordering → exact, filtered kNN (HNSW cannot under-return under filters)
    // the distance is computed once per row, inside the CTE: each use of a stored vector reads it back out of TOAST
    dense = await tx.query(`WITH cand AS MATERIALIZED (SELECT id, embedding <=> $2::vector AS dist FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND embedding IS NOT NULL${mclause})
                            SELECT id, 1 - dist AS sim FROM cand ORDER BY dist LIMIT 40`, [vids, vec, ...mp]);
  } else if (vec) {
    const caps = await dbCaps();
    if (caps.iterativeScan) await tx.query("SET LOCAL hnsw.iterative_scan = strict_order");
    await tx.query(`SET LOCAL hnsw.ef_search = ${Math.max(10, Math.min(1000, Math.floor(config().HNSW_EF_SEARCH)))}`);
    dense = await tx.query("SELECT id, 1 - (embedding <=> $2::vector) AS sim FROM document_chunks WHERE version_id = ANY($1::uuid[])" + mclause + " ORDER BY embedding <=> $2::vector LIMIT 40", [vids, vec, ...mp]);
  }
  const ts = terms(question);
  let lex: { rows: { id: string }[] } = { rows: [] };
  if (ts.length) lex = await tx.query(
    `SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content_tsv @@ to_tsquery('simple', $2)
      ORDER BY ts_rank_cd(content_tsv, to_tsquery('simple', $2)) DESC LIMIT 40`, [vids, ts.map((t) => `'${t.replace(/'/g, "")}'`).join(" | ")]);
  const ids = identifiers(question);
  const identRows: { id: string }[] = [];
  for (const id of ids) {
    const r = id.length >= 3
      ? await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content ILIKE '%' || $2 || '%' LIMIT 15", [vids, id.replace(/[\\%_]/g, "\\$&")])
      : await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content ~* ('(^|[^[:alnum:]])' || $2 || '([^[:alnum:]]|$)') LIMIT 15", [vids, id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")]);
    identRows.push(...r.rows);
  }
  // stemmed full-text: "terminate" ⇄ "termination"
  const words = [...new Set(question.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((t) => t.length >= 3 && !STOP.has(t)))].slice(0, 16);
  let lexEn: { rows: { id: string }[] } = { rows: [] };
  if (words.length) lexEn = await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content_tsv_en @@ to_tsquery('english', $2) ORDER BY ts_rank_cd(content_tsv_en, to_tsquery('english', $2)) DESC LIMIT 40", [vids, words.join(" | ")]).catch(() => ({ rows: [] }));
  // typo tolerance: when exact/stemmed matching finds little, use trigram word similarity ("projct" → "project")
  const fuzzyRows: { id: string }[] = []; let fuzzy = false;
  if (lex.rows.length + lexEn.rows.length < 6) {
    for (const w of words.filter((t) => t.length >= 5).slice(0, 4)) {
      const fr = await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND $2 <% content ORDER BY word_similarity($2, content) DESC LIMIT 10", [vids, w]).catch(() => ({ rows: [] }));
      if (fr.rows.length) { fuzzy = true; fuzzyRows.push(...fr.rows); }
    }
  }
  // Mixed index: a passage without a vector cannot appear in the dense list, so its word rank stands in for the dense rank it could
  // not earn. Without this, newly uploaded keyword-only documents are always outranked by embedded ones.
  let standIn: { rows: { id: string }[] } = { rows: [] };
  if (vec && unembedded && words.length) standIn = await tx.query(
    `SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND (embedding IS NULL${model ? " OR embedding_model IS DISTINCT FROM $3" : ""}) AND content_tsv_en @@ to_tsquery('english', $2)
      ORDER BY ts_rank_cd(content_tsv_en, to_tsquery('english', $2)) DESC LIMIT 40`, [vids, words.join(" | "), ...mp]);
  // the question names a document ("the project plan file") or asks for an overview ("explain the project"): bring that document's opening chunks
  const nameMatched = versions.filter((v) => namedIn(question, v.docName));
  const overview = OVERVIEW_RE.test(question) || words.length === 0;
  const opening: { id: string; w: number }[] = [];
  const openFor = overview && !nameMatched.length ? versions.slice(0, 4) : nameMatched.slice(0, 3);
  for (const v of openFor) for (const [k, row] of (await tx.query("SELECT id FROM document_chunks WHERE version_id=$1 ORDER BY ord LIMIT 6", [v.versionId])).rows.entries()) opening.push({ id: row.id, w: k < 3 ? 1.3 : 1 });
  const fused = rrf([dense.rows.map((r) => ({ id: r.id })), standIn.rows.map((r) => ({ id: r.id })), lex.rows.map((r) => ({ id: r.id })), lexEn.rows.map((r) => ({ id: r.id })), fuzzyRows.map((r) => ({ id: r.id })), identRows.map((r) => ({ id: r.id, w: 1.5 })), opening]);
  // Words alone miss paraphrases. With vectors missing and too little matched, offer the opening passages as well (low weight): the model
  // and the verifier still decide whether they answer anything.
  if ((!vec || unembedded) && fused.size < limit) {
    const first = await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) ORDER BY ord, version_id LIMIT $2", [vids, limit]);
    for (const r of first.rows) if (!fused.has(r.id)) fused.set(r.id, 0.001);
  }
  const ordered = [...fused.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit * 3).map(([id]) => id);
  if (!ordered.length) return { ...empty, mode: exact ? "exact" : "hnsw", eligibleChunks: total };
  const rows = (await tx.query(
    `SELECT c.id, c.document_id, c.version_id, c.page_start, c.page_end, c.section, c.kind, c.content, c.bbox, c.ord, d.display_name, v.version_no
       FROM document_chunks c JOIN documents d ON d.id=c.document_id JOIN document_versions v ON v.id=c.version_id WHERE c.id = ANY($1::uuid[])`, [ordered])).rows;
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  const ranked = ordered.map((id) => byId.get(id)).filter(Boolean).map((r) => ({ ...r, documentId: r.document_id as string }));
  const picked = diversify(ranked, overview || nameMatched.length ? Math.max(limit, 12) : limit, versions.length);
  let budget = 12000;
  const evidence: Evidence[] = [];
  for (const r of picked) {
    if (budget - r.content.length < 0 && evidence.length >= 3) break;
    budget -= r.content.length;
    const v = versions.find((x) => x.versionId === r.version_id)!;
    evidence.push({ eid: `E${evidence.length + 1}`, chunkId: r.id, documentId: r.document_id, versionId: r.version_id, docName: r.display_name, versionNo: r.version_no, pageStart: r.page_start, pageEnd: r.page_end, section: r.section, kind: r.kind, content: r.content, bbox: r.bbox, partialCoverage: v.unreadablePages > 0 });
  }
  return { pending, versions, evidence, mode: exact ? "exact" : "hnsw", eligibleChunks: total, overview, nameMatched: nameMatched.map((v) => v.docName), fuzzy, lexicalHits: lex.rows.length + lexEn.rows.length, identHits: identRows.length, bestSim: Number(dense.rows[0]?.sim ?? 0), keywordOnly: unembedded };
}
