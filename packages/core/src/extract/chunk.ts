export type Rect = { page: number; x: number; y: number; w: number; h: number };
export type ChunkDraft = { kind: "text" | "table"; pageStart: number; pageEnd: number; section: string | null; content: string; bbox: Rect[] | null; tableIdx?: number };
export type ChunkPage = { pageNo: number; mode: string; lines: { t: string; x: number; y: number; w: number; h: number }[]; text: string };
export type ChunkTable = { page_start: number; page_end: number; caption?: string; header: string[]; rows: string[][]; bbox: { x: number; y: number; w: number; h: number } | null };

export const CHUNK_TARGET = 1000, CHUNK_MAX = 1500, OVERLAP = 160, ROWS_PER_TABLE_CHUNK = 12;
const HEADING_RE = /^(\d+(\.\d+)*\.?|[A-Z]\.|article\s+\w+|section\s+\w+|clause\s+\w+|schedule\s+\w+|annex\s+\w+)\s+\S/i;
const TABLE_CHUNK_MAX = 4000, HEADER_LABEL_MAX = 80;
/** Pieces no longer than `max`, cut at a space when there is one. A minified file or a huge cell must not become one giant chunk. */
export function wrap(s: string, max: number): string[] {
  if (s.length <= max) return [s];
  const out: string[] = [];
  let i = 0;
  while (s.length - i > max) { const cut = s.lastIndexOf(" ", i + max); const end = cut > i + max / 2 ? cut : i + max; out.push(s.slice(i, end)); i = s[end] === " " ? end + 1 : end; }
  out.push(s.slice(i));
  return out;
}

export function chunkDocument(pages: ChunkPage[], tables: ChunkTable[]): ChunkDraft[] {
  const out: ChunkDraft[] = [];
    // Body text size = the height that carries the most CHARACTERS (not the median line: small table/footer lines would drag a median
  // below the body size and make every body line look like a heading, which shattered a 41-page policy into 400 tiny chunks).
  const hist = new Map<number, number>();
  for (const p of pages) for (const l of p.lines) { const k = Math.round(l.h * 2) / 2; hist.set(k, (hist.get(k) ?? 0) + l.t.length); }
  const medianH = [...hist.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10;   // name kept: it is the reference body height
  let section: string | null = null;
  let buf: { t: string; page: number; rect?: Rect }[] = [];
  let bufSection: string | null = null;
  const size = () => buf.reduce((n, b) => n + b.t.length + 1, 0);
  const flush = (keepOverlap: boolean) => {
    if (!buf.length) return;
    const content = buf.map((b) => b.t).join("\n").trim();
    if (content.length >= 20) {
      const rects = buf.filter((b) => b.rect).map((b) => b.rect!);
      out.push({ kind: "text", pageStart: buf[0]!.page, pageEnd: buf[buf.length - 1]!.page, section: bufSection, content, bbox: rects.length ? rects.slice(0, 60) : null });
    }
    if (keepOverlap) { // carry the last ~OVERLAP chars of lines so facts that straddle a boundary stay retrievable
      const keep: typeof buf = []; let n = 0;
      for (let i = buf.length - 1; i >= 0 && n < OVERLAP; i--) { keep.unshift(buf[i]!); n += buf[i]!.t.length + 1; }
      buf = keep.length < buf.length ? keep : [];
    } else buf = [];
    bufSection = section;
  };
  for (const p of pages) {
    if (p.mode === "unreadable") continue;
    const lines = p.lines.length ? p.lines : p.text.split("\n").filter(Boolean).map((t) => ({ t, x: 0, y: 0, w: 0, h: medianH }));
    for (const l of lines.flatMap((x) => (x.t.length <= CHUNK_MAX ? [{ ...x, piece: false }] : wrap(x.t, CHUNK_MAX).map((t) => ({ ...x, t, piece: true }))))) {
      const isHeading = !l.piece && l.t.length < 100 && !/[.;,]$/.test(l.t) && (l.h > medianH * 1.15 || (HEADING_RE.test(l.t) && l.t.split(" ").length <= 12) || /^#{1,6}\s/.test(l.t));
      if (isHeading) { flush(false); section = l.t.replace(/^#{1,6}\s*/, ""); bufSection = section; }
      const rect = l.w > 0 ? { page: p.pageNo, x: l.x, y: l.y, w: l.w, h: l.h } : undefined;
      if (size() + l.t.length > CHUNK_MAX || (size() >= CHUNK_TARGET && /[.!?]$/.test(buf[buf.length - 1]?.t ?? ""))) flush(true);
      buf.push({ t: l.t, page: p.pageNo, rect });
      if (!bufSection) bufSection = section;
    }
  }
  flush(false);
  tables.forEach((t, idx) => {
    const cols = t.header.map((h, i) => h.trim().slice(0, HEADER_LABEL_MAX) || `col${i + 1}`);
    const head = `Table${t.caption ? `: ${t.caption.slice(0, 200)}` : ""} (pages ${t.page_start}${t.page_end > t.page_start ? `–${t.page_end}` : ""})\nColumns: ${cols.join(" | ")}`;
    const groups: { body: string[]; from: number; to: number }[] = [];
    const emit = (body: string[], range = "") => out.push({ kind: "table", pageStart: t.page_start, pageEnd: t.page_end, section: t.caption ?? null, content: `${head}${range}\n${body.join("\n")}`, bbox: t.bbox ? [{ page: t.page_start, ...t.bbox }] : null, tableIdx: idx });
    let body: string[] = [], chars = 0, from = 1, last = 1;
    t.rows.forEach((row, r) => {
      const line = cols.map((c, i) => `${c}=${(row[i] ?? "").trim()}`).join("; ");
      for (const [k, piece] of wrap(line, TABLE_CHUNK_MAX).entries()) {
        const text = `Row ${r + 1}${k ? " (cont.)" : ""}: ${piece}`;
        if (body.length && (body.length >= ROWS_PER_TABLE_CHUNK || chars + text.length > TABLE_CHUNK_MAX)) { groups.push({ body, from, to: last }); body = []; chars = 0; }
        if (!body.length) from = r + 1; last = r + 1;
        body.push(text); chars += text.length + 1;
      }
    });
    if (body.length || !t.rows.length) groups.push({ body, from, to: last });
    // A split table SAYS which rows each piece holds, so neither the model nor the calculator mistakes a piece for the whole.
    for (const g of groups) emit(g.body, groups.length > 1 ? ` (rows ${g.from}–${g.to} of ${t.rows.length})` : "");
  });
  return out;
}

/** TXT/Markdown → pseudo pages (~2.5k chars, paragraph aligned). Provenance is "section N", no geometry. */
export function textToPages(text: string): ChunkPage[] {
  const paras = text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const pages: ChunkPage[] = []; let cur: string[] = []; let n = 0;
  const push = () => { if (!cur.length) return; const t = cur.join("\n\n"); pages.push({ pageNo: pages.length + 1, mode: "digital", text: t, lines: t.split("\n").filter(Boolean).map((x) => ({ t: x, x: 0, y: 0, w: 0, h: 10 })) }); cur = []; n = 0; };
  for (const p of paras) { if (n + p.length > 2500) push(); cur.push(p); n += p.length; }
  push();
  return pages;
}
