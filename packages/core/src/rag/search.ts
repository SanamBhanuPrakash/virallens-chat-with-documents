import type { Tx } from "../db/index.js";
import { namedIn, terms } from "./retrieve.js";

export type SearchHit = { documentId: string; name: string; versionId: string; versionNo: number; page: number; pageEnd: number; kind: string; snippet: string; chunkId: string };
export type SearchResult = { query: string; documents: { documentId: string; name: string; versionNo: number; nameMatch: boolean; hits: SearchHit[] }[] };

/** Find documents by what is INSIDE them (and by name): stemmed full-text + exact phrase + typo-tolerant trigram. Lexical only: instant and free of embedding quota.
 *  Snippets mark matches with ⟦ ⟧ (the UI renders them; document text is never treated as HTML). */
export async function searchContents(tx: Tx, rawQuery: string): Promise<SearchResult> {
  const query = rawQuery.normalize("NFKC").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 120);
  const out: SearchResult = { query, documents: [] };
  if (query.length < 2) return out;
  const vs = (await tx.query(`SELECT d.id AS document_id, d.display_name, v.id AS version_id, v.version_no FROM documents d JOIN document_versions v ON v.id = d.current_version_id
                               WHERE d.deleted_at IS NULL AND v.status IN ('ready','ready_with_warnings')`)).rows;
  if (!vs.length) return out;
  const vids = vs.map((v) => v.version_id as string);
  const words = [...new Set(query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((t) => t.length >= 2))].slice(0, 8);
  const tsq = words.map((w) => `${w}:*`).join(" & ");            // every word must appear (prefix match), like a search box
  const tsqAny = words.join(" | ");
  const scores = new Map<string, number>(); const add = (ids: string[], w: number) => ids.forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + w / (60 + i)));
  if (words.length) {
    add((await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content_tsv_en @@ to_tsquery('english', $2) ORDER BY ts_rank_cd(content_tsv_en, to_tsquery('english', $2)) DESC LIMIT 60", [vids, tsq]).catch(() => ({ rows: [] }))).rows.map((r) => r.id), 1.2);
    if (query.length >= 3) add((await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND content ILIKE '%' || $2 || '%' LIMIT 40", [vids, query.replace(/[\\%_]/g, "\\$&")])).rows.map((r) => r.id), 1.5);   // exact phrase
    if (scores.size < 8) for (const w of words.filter((t) => t.length >= 4).slice(0, 3)) add((await tx.query("SELECT id FROM document_chunks WHERE version_id = ANY($1::uuid[]) AND $2 <% content ORDER BY word_similarity($2, content) DESC LIMIT 20", [vids, w]).catch(() => ({ rows: [] }))).rows.map((r) => r.id), 0.6);   // typos
  }
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const rows = ranked.length ? (await tx.query(
    `SELECT c.id, c.document_id, c.version_id, c.page_start, c.page_end, c.kind, c.content,
            CASE WHEN c.content_tsv_en @@ to_tsquery('english', $2) THEN ts_headline('english', c.content, to_tsquery('english', $2), 'StartSel=⟦,StopSel=⟧,MaxWords=26,MinWords=10,MaxFragments=1') ELSE NULL END AS hl
       FROM document_chunks c WHERE c.id = ANY($1::uuid[])`, [ranked.map(([id]) => id), tsqAny || "x"])).rows : [];
  const byId = new Map(rows.map((r) => [r.id as string, r])); const info = new Map(vs.map((v) => [v.version_id as string, v]));
  const grouped = new Map<string, SearchResult["documents"][number]>();
  for (const [id] of ranked) {
    const r = byId.get(id); if (!r) continue; const v = info.get(r.version_id)!;
    const g = grouped.get(r.document_id) ?? { documentId: r.document_id, name: v.display_name, versionNo: v.version_no, nameMatch: false, hits: [] as SearchHit[] };
    if (g.hits.length < 3) {
      let snippet = (r.hl as string | null) ?? String(r.content).replace(/\s+/g, " ").slice(0, 170);
      snippet = snippet.replace(/\s+/g, " ").trim(); if (r.hl && r.hl.length < String(r.content).length) snippet = `…${snippet}…`;
      g.hits.push({ documentId: r.document_id, name: v.display_name, versionId: r.version_id, versionNo: v.version_no, page: r.page_start, pageEnd: r.page_end, kind: r.kind, snippet, chunkId: r.id });
    }
    grouped.set(r.document_id, g);
  }
  for (const v of vs) if (namedIn(query, v.display_name) || v.display_name.toLowerCase().includes(query.toLowerCase())) { const g = grouped.get(v.document_id) ?? { documentId: v.document_id, name: v.display_name, versionNo: v.version_no, nameMatch: true, hits: [] }; g.nameMatch = true; grouped.set(v.document_id, g); }
  out.documents = [...grouped.values()].slice(0, 12);
  void terms;
  return out;
}
