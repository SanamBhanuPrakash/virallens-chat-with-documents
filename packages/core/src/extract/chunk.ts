export type Rect = { page: number; x: number; y: number; w: number; h: number };
export type ChunkDraft = { kind: "text" | "table"; pageStart: number; pageEnd: number; section: string | null; content: string; bbox: Rect[] | null; tableIdx?: number };
export type ChunkPage = { pageNo: number; mode: string; lines: { t: string; x: number; y: number; w: number; h: number }[]; text: string };
export type ChunkTable = { page_start: number; page_end: number; caption?: string; header: string[]; rows: string[][]; bbox: { x: number; y: number; w: number; h: number } | null };

export const CHUNK_TARGET = 1000, CHUNK_MAX = 1500, OVERLAP = 160, ROWS_PER_TABLE_CHUNK = 12;
const HEADING_RE = /^(\d+(\.\d+)*\.?|[A-Z]\.|article\s+\w+|section\s+\w+|clause\s+\w+|schedule\s+\w+|annex\s+\w+)\s+\S/i;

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
    for (const l of lines) {
      const isHeading = l.t.length < 100 && !/[.;,]$/.test(l.t) && (l.h > medianH * 1.15 || (HEADING_RE.test(l.t) && l.t.split(" ").length <= 12) || /^#{1,6}\s/.test(l.t));
      if (isHeading) { flush(false); section = l.t.replace(/^#{1,6}\s*/, ""); bufSection = section; }
      const rect = l.w > 0 ? { page: p.pageNo, x: l.x, y: l.y, w: l.w, h: l.h } : undefined;
      if (size() + l.t.length > CHUNK_MAX || (size() >= CHUNK_TARGET && /[.!?]$/.test(buf[buf.length - 1]?.t ?? ""))) flush(true);
      buf.push({ t: l.t, page: p.pageNo, rect });
      if (!bufSection) bufSection = section;
    }
  }
  flush(false);
  tables.forEach((t, idx) => {
    const cols = t.header.map((h, i) => h.trim() || `col${i + 1}`);
    for (let r = 0; r < Math.max(1, t.rows.length); r += ROWS_PER_TABLE_CHUNK) {
      const slice = t.rows.slice(r, r + ROWS_PER_TABLE_CHUNK);
      const head = `Table${t.caption ? `: ${t.caption}` : ""} (pages ${t.page_start}${t.page_end > t.page_start ? `–${t.page_end}` : ""})\nColumns: ${cols.join(" | ")}`;
      const body = slice.map((row, k) => `Row ${r + k + 1}: ` + cols.map((c, i) => `${c}=${(row[i] ?? "").trim()}`).join("; ")).join("\n");
      out.push({ kind: "table", pageStart: t.page_start, pageEnd: t.page_end, section: t.caption ?? null, content: `${head}\n${body}`, bbox: t.bbox ? [{ page: t.page_start, ...t.bbox }] : null, tableIdx: idx });
    }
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
