import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";

export type Line = { t: string; x: number; y: number; w: number; h: number; cells: Cell[] };
export type Cell = { t: string; x: number; x1: number };
export type PageTable = { header: string[]; rows: string[][]; bbox: { x: number; y: number; w: number; h: number }; caption?: string; confidence: number };
export type PageResult = {
  pageNo: number; width: number; height: number;
  mode: "digital" | "vision_ocr" | "unreadable";
  text: string;              // prose text with table lines removed, reading order
  lines: { t: string; x: number; y: number; w: number; h: number }[]; // top-left origin, for highlights
  tables: PageTable[];
  flags: Record<string, unknown>;
  errorCode?: string;
  scanCandidate: boolean;
};
export type ExtractError = { code: "encrypted" | "corrupt" | "too_many_pages"; message: string };

const OPS = pdfjs.OPS as Record<string, number>;
/** Layout analysis is super-linear in the number of text runs; a real page has a few thousand at most. */
const MAX_RUNS_PER_PAGE = 30_000;
const OPEN = (data: Uint8Array) => pdfjs.getDocument({
  data, isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0,
  stopAtErrors: false, maxImageSize: 8_000_000, enableXfa: false,
});

export async function openPdf(bytes: Buffer, maxPages: number) {
  let doc;
  try { doc = await OPEN(new Uint8Array(bytes)).promise; }
  catch (e: any) {
    if (e?.name === "PasswordException") throw Object.assign(new Error("PDF is password-protected"), { extractCode: "encrypted" });
    throw Object.assign(new Error("PDF could not be parsed"), { extractCode: "corrupt" });
  }
  if (doc.numPages > maxPages) { await doc.destroy(); throw Object.assign(new Error(`PDF has ${doc.numPages} pages; limit is ${maxPages}`), { extractCode: "too_many_pages" }); }
  return doc;
}

/** Walks the operator list once: text render modes, fill colours, and page-scale raster coverage (CTM-tracked). */
function inspectOps(ops: { fnArray: number[]; argsArray: any[] }, W: number, H: number) {
  let ctm = [1, 0, 0, 1, 0, 0]; const stack: { ctm: number[]; mode: number; white: boolean }[] = [];
  let mode = 0, white = false;
  let invisible = 0, visible = 0, whiteText = 0, imageCoverage = 0, imageArea = 0, images = 0, pathOps = 0;
  const invisibleTexts: string[] = [], visibleTexts: string[] = [];
  const opText = (a: any) => (Array.isArray(a?.[0]) ? a[0] : []).map((g: any) => (g && typeof g === 'object' ? g.unicode ?? '' : '')).join('');
  const mul = (m: number[], n: number[]) => [m[0]! * n[0]! + m[2]! * n[1]!, m[1]! * n[0]! + m[3]! * n[1]!, m[0]! * n[2]! + m[2]! * n[3]!, m[1]! * n[2]! + m[3]! * n[3]!, m[0]! * n[4]! + m[2]! * n[5]! + m[4]!, m[1]! * n[4]! + m[3]! * n[5]! + m[5]!];
  const isWhite = (r: number, g: number, b: number) => r > 0.94 && g > 0.94 && b > 0.94;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const f = ops.fnArray[i]!, a = ops.argsArray[i];
    if (f === OPS.save) stack.push({ ctm: [...ctm], mode, white });
    else if (f === OPS.restore) { const s = stack.pop(); if (s) { ctm = s.ctm; mode = s.mode; white = s.white; } }
    else if (f === OPS.transform && Array.isArray(a)) ctm = mul(ctm, a as number[]);
    else if (f === OPS.constructPath || f === OPS.fill || f === OPS.stroke || f === OPS.eoFill || f === OPS.fillStroke) pathOps++;
    else if (f === OPS.setTextRenderingMode) mode = a?.[0] ?? 0;
    else if (f === OPS.setFillGray) white = isWhite(a[0] / (a[0] > 1 ? 255 : 1), a[0] / (a[0] > 1 ? 255 : 1), a[0] / (a[0] > 1 ? 255 : 1));
    else if (f === OPS.setFillRGBColor) {
      if (typeof a?.[0] === "string") { const h = a[0].replace("#", ""); white = h.length === 6 && parseInt(h.slice(0, 2), 16) > 240 && parseInt(h.slice(2, 4), 16) > 240 && parseInt(h.slice(4, 6), 16) > 240; }
      else { const k = Math.max(...a) > 1 ? 255 : 1; white = isWhite(a[0] / k, a[1] / k, a[2] / k); }
    }
    else if (f === OPS.showText || f === OPS.showSpacedText || f === OPS.nextLineShowText || f === OPS.nextLineSetSpacingShowText) {
      const t = opText(a).replace(/\s+/g, ' ').trim();
      if (mode === 3) { invisible++; if (t) invisibleTexts.push(t); } else { visible++; if (white) whiteText++; if (t) visibleTexts.push(t); }
    } else if (f === OPS.paintImageXObject || f === OPS.paintInlineImageXObject) {
      images++; const w = Math.abs(ctm[0]! * ctm[3]! - ctm[1]! * ctm[2]!); imageCoverage = Math.max(imageCoverage, w / (W * H)); imageArea += w / (W * H);
    }
  }
  return { invisible, visible, whiteText, images, imageCoverage, imageArea, pathOps, invisibleTexts, visibleTexts };
}

export async function extractPage(doc: pdfjs.PDFDocumentProxy, pageNo: number): Promise<PageResult> {
  const page = await doc.getPage(pageNo);
  try {
    const vp = page.getViewport({ scale: 1 });
    const W = vp.width, H = vp.height;
    const [tc, ops] = await Promise.all([page.getTextContent(), page.getOperatorList()]);
    const oi = inspectOps(ops as any, W, H);
    const flags: Record<string, unknown> = {};
    const runs: { t: string; x: number; y: number; w: number; h: number }[] = [];
    let offPage = 0, tiny = 0, rotated = 0;
    for (const it of tc.items as any[]) {
      const s: string = it.str; if (!s || !s.trim()) continue;
      // Into VIEWPORT space (top-left origin): a /Rotate'd landscape page or a shifted MediaBox must not push real text "off page".
      const [a, b, , d, e, f] = pdfjs.Util.transform(vp.transform, it.transform) as number[];
      const h = Math.hypot(a!, b!) || Math.abs(d!) || it.height || 10;
      if (Math.abs(b!) > Math.abs(a!) * 0.2) { rotated++; }
      if (e! < -2 || e! > W + 2 || f! < -2 || f! > H + 2) { offPage++; continue; }
      if (h < 2) { tiny++; continue; }
      runs.push({ t: s, x: e!, y: f!, w: it.width || s.length * h * 0.5, h });
    }
    if (runs.length > MAX_RUNS_PER_PAGE) {
      return { pageNo, width: W, height: H, mode: "unreadable", text: "", lines: [], tables: [], flags: { text_runs: runs.length }, errorCode: "page_too_complex", scanCandidate: false };
    }
    if (offPage) flags.offpage_text_runs = offPage;
    if (tiny) flags.tiny_text_runs = tiny;
    if (rotated) flags.rotated_runs = rotated;
    if (oi.invisible) flags.invisible_text_ops = oi.invisible;
    if (oi.whiteText) flags.white_text_ops = oi.whiteText;
    if (oi.invisible && oi.images === 0) flags.hidden_text_without_image = true; // suspicious: invisible text with no raster behind it
    if (oi.invisible && oi.images > 0) flags.ocr_text_layer_likely = true;       // legitimate scanned PDF with OCR layer

    let used = runs;
    if (oi.invisible && oi.images === 0 && oi.invisibleTexts.length) {
      const vis = oi.visibleTexts.join("\n");
      const hid = new Set(oi.invisibleTexts);
      const kept = runs.filter((r) => { const t = r.t.replace(/\s+/g, " ").trim(); return !(t && [...hid].some((h) => h.includes(t)) && !vis.includes(t)); });
      if (kept.length < runs.length) { flags.hidden_text_excluded_runs = runs.length - kept.length; used = kept; }
    }
    const { ordered, columns } = orderPage(used, W);
    if (columns > 1) flags.columns = columns;
    const { tables, prose } = detectTables(ordered);
    const textChars = prose.map((l) => l.t).join("").length + tables.reduce((n, t) => n + t.rows.flat().join("").length, 0);
    // A page with almost no text layer is an OCR candidate when something is actually DRAWN on it: one page-sized image, several image tiles that
    // together cover much of the page, or a lot of vector artwork (text converted to outlines by a slide/print/design tool). Blank pages are skipped.
    const drawn = oi.imageCoverage >= 0.4 || oi.imageArea >= 0.3 || oi.images >= 3 || oi.pathOps >= 40;
    if (textChars < 30 && drawn && oi.imageCoverage < 0.4) flags.ocr_reason = oi.imageArea >= 0.3 || oi.images >= 3 ? "image_tiles" : "vector_outlines";
    const scanCandidate = textChars < 30 && drawn;
    return {
      pageNo, width: W, height: H, mode: scanCandidate ? "unreadable" : "digital",
      text: prose.map((l) => l.t).join("\n"),
      lines: prose.map((l) => ({ t: l.t, x: l.x, y: l.y - l.h, w: l.w, h: l.h })),
      tables, flags, scanCandidate,
    };
  } finally { page.cleanup(); }
}

/** Baseline clustering → lines of cells. Cells split where the horizontal gap is large (table columns). */
function groupLines(runs: { t: string; x: number; y: number; w: number; h: number }[]): Line[] {
  const sorted = [...runs].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: typeof runs[] = [];
  for (const r of sorted) {
    const row = rows.find((g) => Math.abs(g[0]!.y - r.y) <= Math.max(2, Math.min(g[0]!.h, r.h) * 0.45));
    if (row) row.push(r); else rows.push([r]);
  }
  const out: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const r of row) {
      const last = cells[cells.length - 1];
      const gap = last ? r.x - last.x1 : 0;
      const em = r.h;
      if (last && gap < em * 1.1) { last.t += (gap > em * 0.18 ? " " : "") + r.t; last.x1 = r.x + r.w; }
      else cells.push({ t: r.t, x: r.x, x1: r.x + r.w });
    }
    const x = cells[0]!.x, x1 = cells[cells.length - 1]!.x1;
    const h = Math.max(...row.map((r) => r.h));
    out.push({ t: cells.map((c) => c.t).join("  ").replace(/\s+/g, " ").trim(), x, y: row[0]!.y, w: x1 - x, h, cells });
  }
  return out;
}

/** Column-aware reading order. A gutter is found from PROSE-like runs only (long runs), so tables with short cells
 *  are not mistaken for columns. Full-width lines split the page into vertical bands read left column then right. */
type Run = { t: string; x: number; y: number; w: number; h: number };
function orderPage(runs: Run[], W: number): { ordered: Line[]; columns: number } {
  const single = () => ({ ordered: groupLines(runs).sort((a, b) => a.y - b.y), columns: 1 });
  const prose = runs.filter((r) => r.t.length >= 18 && r.w < W * 0.6 && !/^[\d\s.,%$€£()-]+$/.test(r.t));   // wide runs span the gutter (captions, headers): they must not hide it
  if (prose.length < 8) return single();
  const B = 2, occ = new Array(Math.ceil(W / B)).fill(0);
  for (const r of prose) for (let x = Math.floor(r.x / B); x <= Math.min(occ.length - 1, Math.floor((r.x + r.w) / B)); x++) occ[x]++;
  const quiet = Math.max(1, Math.floor(Math.max(...occ) * 0.1));   // a stray spanning line (title, caption) must not hide a real gutter
  let gutter: [number, number] | null = null, start = -1;
  for (let i = Math.floor(occ.length * 0.25); i < Math.floor(occ.length * 0.75); i++) {
    if (occ[i] <= quiet) { if (start < 0) start = i; } else { if (start >= 0 && (i - start) * B >= 14 && (!gutter || i - start > gutter[1] - gutter[0])) gutter = [start, i]; start = -1; }
  }
  if (!gutter) return single();
  const gx = ((gutter[0] + gutter[1]) / 2) * B;
  const pl = prose.filter((r) => r.x + r.w <= gx + 2), pr = prose.filter((r) => r.x >= gx - 2);
  if (pl.length < 4 || pr.length < 4) return single();
  const yMin = Math.min(...pl.map((r) => r.y), ...pr.map((r) => r.y)) - 3, yMax = Math.max(...pl.map((r) => r.y), ...pr.map((r) => r.y)) + 3;
  const inside = (r: Run) => r.y >= yMin && r.y <= yMax;
  const L = groupLines(runs.filter((r) => inside(r) && r.x + r.w <= gx + 2));
  const R = groupLines(runs.filter((r) => inside(r) && r.x >= gx - 2 && !(r.x + r.w <= gx + 2)));
  const S = groupLines(runs.filter((r) => !inside(r) || (r.x < gx - 2 && r.x + r.w > gx + 2))).sort((a, b) => a.y - b.y);
  const out: Line[] = []; let lo = -Infinity;
  const band = (hi: number) => { for (const col of [L, R]) out.push(...col.filter((l) => l.y > lo && l.y <= hi).sort((a, b) => a.y - b.y)); };
  for (const sp of S) { band(sp.y - 0.01); out.push(sp); lo = sp.y - 0.01; }
  band(Infinity);
  return { ordered: out, columns: 2 };
}

/** Geometric table detection: consecutive multi-cell lines whose cell left-edges align on shared column anchors. */
/** Precision gate: real tables are dense, short-celled and (usually) numeric. Rejects author blocks, equation fragments and two-column prose. */
function isRealTable(grid: string[][], alignedRatio: number, ncols: number): boolean {
  if (grid.length < 3 || ncols < 2 || ncols > 14 || alignedRatio < 0.6) return false;
  const cells = grid.flat(); const filled = cells.filter((c) => c.trim()).length;
  if (filled / cells.length < 0.6) return false;                                  // sparse = layout, not a table
  const header = grid[0]!; if (header.filter((c) => c.trim()).length < Math.max(2, Math.ceil(ncols * 0.6))) return false;
  const body = grid.slice(1).flat().filter((c) => c.trim());
  const avg = body.reduce((n, c) => n + c.length, 0) / Math.max(1, body.length);
  if (avg > 34) return false;                                                     // long cells = prose columns
  const numeric = body.filter((c) => /\d/.test(c) && c.replace(/[\d\s.,%$€£()+\-–−]/g, "").length <= 3).length / Math.max(1, body.length);
  const shortHeader = header.every((c) => c.length <= 24);
  return numeric >= 0.3 || (shortHeader && ncols >= 3 && grid.length >= 4);       // numeric table, or a tidy short-label matrix
}
function detectTables(ordered: Line[]): { tables: PageTable[]; prose: Line[] } {
  const tables: PageTable[] = []; const prose: Line[] = [];
  let i = 0;
  const multi = (l: Line) => l.cells.length >= 2;
  while (i < ordered.length) {
    if (!multi(ordered[i]!)) { prose.push(ordered[i]!); i++; continue; }
    let j = i; const block: Line[] = [];
    while (j < ordered.length && multi(ordered[j]!) && (block.length === 0 || ordered[j]!.y - block[block.length - 1]!.y < block[block.length - 1]!.h * 3.2)) { block.push(ordered[j]!); j++; }
    const anchors: number[] = [];
    for (const l of block) for (const c of l.cells) if (!anchors.some((a) => Math.abs(a - c.x) < 8 || Math.abs(a - c.x1) < 8)) anchors.push(c.x);
    anchors.sort((a, b) => a - b);
    const aligned = block.filter((l) => l.cells.every((c) => anchors.some((a) => Math.abs(a - c.x) < 8)) || l.cells.length >= 2).length;
    const grid = block.map((l) => { const r = new Array(anchors.length).fill(""); for (const c of l.cells) { let k = 0, d = Infinity; anchors.forEach((x, n) => { const dd = Math.min(Math.abs(x - c.x), Math.abs(x - c.x1)); if (dd < d) { d = dd; k = n; } }); r[k] = (r[k] ? r[k] + " " : "") + c.t; } return r as string[]; });
    if (isRealTable(grid, aligned / block.length, anchors.length)) {
      const rows = grid;
      const prev = prose[prose.length - 1];
      const caption = prev && prev.t.length < 120 && /^(table|figure|schedule|exhibit|annex)\b/i.test(prev.t) ? prev.t : undefined;
      if (caption) prose.pop();
      const x = Math.min(...block.map((l) => l.x)), x1 = Math.max(...block.map((l) => l.x + l.w));
      const y = Math.min(...block.map((l) => l.y - l.h)), y1 = Math.max(...block.map((l) => l.y));
      const filled = rows.flat().filter((c) => c).length / (rows.length * anchors.length);
      tables.push({ header: rows[0]!, rows: rows.slice(1), bbox: { x, y, w: x1 - x, h: y1 - y }, caption, confidence: Math.round(Math.min(1, aligned / block.length * 0.5 + filled * 0.5) * 100) / 100 });
      i = j;
    } else { prose.push(ordered[i]!); i++; }
  }
  return { tables, prose };
}

/** Renders ONE page to a bounded PNG for vision OCR (≤150 DPI, longest side capped), then releases resources. */
export async function renderPagePng(doc: pdfjs.PDFDocumentProxy, pageNo: number, maxDpi = 150, maxSide = 1800): Promise<Buffer> {
  const page = await doc.getPage(pageNo);
  try {
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(maxDpi / 72, maxSide / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx as any, viewport: vp, canvas: canvas as any }).promise;
    return canvas.toBuffer("image/png");
  } finally { page.cleanup(); }
}

/** Merge a table that continues across pages (same column count; repeated header dropped). */
export function mergeContinuations(all: { pageNo: number; tables: PageTable[]; height: number }[]) {
  type Merged = PageTable & { page_start: number; page_end: number };
  const out: Merged[] = []; let last: Merged | undefined; let lastPage = -1, lastEndsLow = false;
  const period = /^\s*(?:(?:FY|CY|Q[1-4]|H[12])\s*['’]?\s*)?(?:(?:19|20)?\d{2})?\s*$|^\s*(?:Q|H)[1-4]\s*$/i;   // "2024", "FY24", "Q3": column titles, not data
  for (const p of all) for (const [idx, t] of p.tables.entries()) {
    const startsTop = t.bbox.y < p.height * 0.25 && idx === 0;
    const endsLow = t.bbox.y + t.bbox.h > p.height * 0.65;
    if (last && lastPage === p.pageNo - 1 && startsTop && t.header.length === last.header.length && (!t.caption || /cont/i.test(t.caption))) {
      const sameHeader = t.header.every((h, k) => h.trim().toLowerCase() === (last!.header[k] ?? "").trim().toLowerCase());
      // Without a repeated header, only join when the previous table ran to the foot of its page and this first row is data. Joining two
      // unrelated tables would file one table's figures under the other's column names.
      if (sameHeader || (lastEndsLow && t.header.some((h) => /\d/.test(h) && !period.test(h)))) {
        if (!sameHeader) last.rows.push(t.header);
        last.rows.push(...t.rows); last.page_end = p.pageNo; lastPage = p.pageNo; lastEndsLow = endsLow; continue;
      }
    }
    last = { ...t, rows: [...t.rows], page_start: p.pageNo, page_end: p.pageNo }; lastPage = p.pageNo; lastEndsLow = endsLow; out.push(last);
  }
  return out;
}
