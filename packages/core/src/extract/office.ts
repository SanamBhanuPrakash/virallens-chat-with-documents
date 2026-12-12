// Non-PDF extraction: DOCX, PPTX, XLSX, CSV/TSV, HTML, plain/markdown/code text. Pure TypeScript (fflate + fast-xml-parser), no external binaries.
// Every parser is bounded (zip-bomb guard, row/size caps), keeps tables as tables, and flags hidden content instead of silently indexing it.
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { textToPages, type ChunkPage, type ChunkTable } from "./chunk.js";

export type FileKind = "pdf" | "txt" | "md" | "code" | "csv" | "html" | "docx" | "pptx" | "xlsx" | "image";
export type NonPdfPage = ChunkPage & { flags: Record<string, unknown> };
export type Extracted = { pages: NonPdfPage[]; tables: (ChunkTable & { confidence: number })[]; warnings: string[] };

const CODE_EXT = new Set("py js mjs cjs ts tsx jsx java kt scala c h cc cpp hpp cs go rs rb php swift sql sh bash zsh ps1 bat yaml yml toml ini cfg conf json xml css scss sass less tex r lua pl dart vue svelte gradle properties log diff patch tf proto graphql".split(" "));
export const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "webp", "gif", "bmp"]);
export const ALLOWED_EXT = new Set(["pdf", "txt", "md", "markdown", "csv", "tsv", "html", "htm", "docx", "pptx", "xlsx", ...CODE_EXT, ...IMAGE_EXT]);
export const LEGACY_HINT: Record<string, string> = { doc: "DOCX or PDF", ppt: "PPTX or PDF", xls: "XLSX or CSV", rtf: "DOCX, TXT or PDF", pages: "DOCX or PDF", numbers: "XLSX or CSV", key: "PPTX or PDF", odt: "DOCX or PDF", heic: "JPG or PNG", heif: "JPG or PNG", tiff: "PNG, JPG or PDF", tif: "PNG, JPG or PDF" };
export const extOf = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

// Parsing XML costs ~25–40× its size in memory, so BOTH the decompressed bytes and the element count of the parts we read are bounded.
const MAX_UNZIPPED = 40 * 1024 * 1024, MAX_XML_TAGS = 2_000_000, MAX_ROWS = 5000, MAX_COLS = 60;
const tooLarge = (msg: string) => Object.assign(new Error(msg), { extractCode: "too_large" });
export function mimeForKind(kind: FileKind, ext: string): string {
  switch (kind) {
    case "pdf": return "application/pdf"; case "md": return "text/markdown"; case "csv": return ext === "tsv" ? "text/tab-separated-values" : "text/csv";
    case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"; case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "image": return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : "image/bmp";
    default: return "text/plain";   // html and code are stored as text/plain so a browser can never execute them from storage
  }
}

/** Content sniffing: the bytes must match the claimed type. Returns null for anything not allowed or mismatched. */
export function sniffKind(b: Buffer, filename: string): FileKind | null {
  const ext = extOf(filename);
  if (!ALLOWED_EXT.has(ext)) return null;
  if (ext === "pdf") return b.subarray(0, 1024).includes("%PDF-") ? "pdf" : null;
  if (IMAGE_EXT.has(ext)) {
    const png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, gif = b.subarray(0, 3).toString() === "GIF";
    const webp = b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP", bmp = b.subarray(0, 2).toString() === "BM";
    return (png || jpg || gif || webp || bmp) ? "image" : null;
  }
  if (ext === "docx" || ext === "pptx" || ext === "xlsx") {
    if (b[0] !== 0x50 || b[1] !== 0x4b) return null;                                   // "PK" zip container
    try {
      const want = ext === "docx" ? "word/document.xml" : ext === "pptx" ? "ppt/presentation.xml" : "xl/workbook.xml";
      let found = false;
      unzipSync(new Uint8Array(b), { filter: (f) => { found ||= f.name === want; return false; } });   // list the entries; decompress NOTHING here
      return found ? ext : null;
    } catch { return null; }
  }
  // text family: no NUL bytes, decodes as UTF-8 (or, failing that, as Windows-1252)
  if (b.subarray(0, 8192).includes(0)) return null;
  const text = decodeText(b); if (text === null) return null;
  if (ext === "md" || ext === "markdown") return "md"; if (ext === "txt") return "txt"; if (ext === "csv" || ext === "tsv") return "csv"; if (ext === "html" || ext === "htm") return "html";
  return "code";
}
export function decodeText(b: Buffer): string | null {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b).replace(/^﻿/, ""); }
  catch { try { return new TextDecoder("windows-1252").decode(b); } catch { return null; } }
}

const xml = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", trimValues: false, processEntities: true });
type N = Record<string, any>;
const tagOf = (n: N) => Object.keys(n).find((k) => k !== ":@" && k !== "#text") ?? "#text";
const kids = (n: N): N[] => { const v = n[tagOf(n)]; return Array.isArray(v) ? (v as N[]) : []; };
function textOf(nodes: N[], skip: (n: N) => boolean = () => false): string {
  let out = "";
  for (const n of nodes) {
    if (skip(n)) continue; const t = tagOf(n);
    if (t === "#text") out += String(n["#text"] ?? "");
    else if (t === "w:t" || t === "a:t" || t === "t") out += textOf(kids(n), skip);
    else if (t === "w:tab" || t === "a:tab") out += "\t"; else if (t === "w:br" || t === "a:br") out += "\n";
    else if (t === "w:delText") continue;
    else out += textOf(kids(n), skip);
  }
  return out;
}
const find = (nodes: N[], tag: string): N[] => nodes.filter((n) => tagOf(n) === tag);
const deep = (nodes: N[], tag: string, acc: N[] = []): N[] => { for (const n of nodes) { if (tagOf(n) === tag) acc.push(n); deep(kids(n), tag, acc); } return acc; };
const unzipText = (b: Buffer, pick: (name: string) => boolean): Record<string, string> => {
  let total = 0, tags = 0;
  const files = unzipSync(new Uint8Array(b), { filter: (f) => { if (!pick(f.name)) return false; total += f.originalSize; if (total > MAX_UNZIPPED) throw tooLarge("This file is too large when decompressed. Split it into smaller files."); return true; } });
  for (const v of Object.values(files)) for (let i = 0; i < v.length; i++) if (v[i] === 0x3c && ++tags > MAX_XML_TAGS) throw tooLarge("This file has too many elements to process. Split it into smaller files.");
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new TextDecoder().decode(v)]));
};
/** Content controls, smart tags and simple fields only WRAP real paragraphs and runs: splice their children in, or the text is lost. */
const unwrap = (nodes: N[]): N[] => nodes.flatMap((n) => (["w:sdt", "w:sdtContent", "w:smartTag", "w:fldSimple", "w:customXml"].includes(tagOf(n)) ? unwrap(kids(n)) : [n]));
const pageify = (paras: string[]): NonPdfPage[] => {
  const pages = textToPages(paras.join("\n\n"));
  return pages.map((p) => ({ ...p, flags: {} }));
};

// ───────── DOCX ─────────
export function extractDocx(b: Buffer): Extracted {
  const files = unzipText(b, (n) => n === "word/document.xml" || /^word\/(header|footer)\d*\.xml$/.test(n));
  const doc = xml.parse(files["word/document.xml"]!) as N[]; const body = kids(find(doc, "w:document")[0] ?? {}); const bodyNodes = kids(find(body, "w:body")[0] ?? {});
  const paras: string[] = []; const tables: Extracted["tables"] = []; let hidden = 0, charCount = 0;
  const vanish = (n: N) => deep(kids(n), "w:vanish").length > 0;     // hidden runs: excluded and reported, never silently indexed
  const paraText = (p: N): string => { let s = ""; for (const r of unwrap(kids(p))) { if (tagOf(r) === "w:r" || tagOf(r) === "w:hyperlink" || tagOf(r) === "w:ins") { if (tagOf(r) === "w:r" && vanish(find(kids(r), "w:rPr")[0] ?? {})) { hidden++; continue; } s += textOf(tagOf(r) === "w:r" ? [r] : kids(r)); } } return s; };
  for (const n of unwrap(bodyNodes)) {
    const t = tagOf(n);
    if (t === "w:p") {
      const ppr = find(kids(n), "w:pPr")[0]; const style = (find(kids(ppr ?? {}), "w:pStyle")[0]?.[":@"] as N | undefined)?.["@_w:val"] as string | undefined; const isList = deep(kids(ppr ?? {}), "w:numPr").length > 0;
      let s = paraText(n).replace(/\s+/g, " ").trim(); if (!s) continue;
      const h = style && /^(Heading|Title)(\d)?/i.exec(style); if (h) s = `${"#".repeat(Math.min(6, h[2] ? Number(h[2]) : 1))} ${s}`; else if (isList) s = `• ${s}`;
      paras.push(s); charCount += s.length;
    } else if (t === "w:tbl") {
      const rows = find(unwrap(kids(n)), "w:tr").map((tr) => find(unwrap(kids(tr)), "w:tc").map((tc) => find(unwrap(kids(tc)), "w:p").map((p) => paraText(p).replace(/\s+/g, " ").trim()).filter(Boolean).join(" ")));
      const clean = rows.filter((r) => r.some((c) => c));
      if (clean.length >= 2) tables.push({ page_start: Math.max(1, Math.ceil(charCount / 2500)), page_end: Math.max(1, Math.ceil(charCount / 2500)), caption: paras[paras.length - 1] && paras[paras.length - 1]!.length < 100 ? paras[paras.length - 1] : undefined, header: clean[0]!, rows: clean.slice(1, MAX_ROWS + 1), bbox: null, confidence: 1 });
    }
  }
  const pages = pageify(paras); const warnings: string[] = [];
  if (hidden) { warnings.push(`${hidden} hidden text run(s) were excluded`); pages[0]!.flags.hidden_text_excluded_runs = hidden; }
  if (!pages.length && !tables.length) pages.push({ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} });
  return { pages, tables, warnings };
}

// ───────── PPTX ─────────
export function extractPptx(b: Buffer): Extracted {
  const files = unzipText(b, (n) => /^ppt\/slides\/(_rels\/)?slide\d+\.xml(\.rels)?$/.test(n) || /^ppt\/notesSlides\/notesSlide\d+\.xml$/.test(n));
  const num = (n: string) => Number(/(\d+)\.xml$/.exec(n)?.[1] ?? 0);
  const slides = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, c) => num(a) - num(c));
  // notesSlideN is NOT the notes of slide N: each slide's relationships file says which notes part belongs to it.
  const linked = Object.keys(files).some((n) => n.endsWith(".rels"));
  const notesOf = (slide: string) => {
    if (!linked) return files[`ppt/notesSlides/notesSlide${num(slide)}.xml`];   // a deck with no relationship parts at all: match by number
    const rels = files[slide.replace("slides/", "slides/_rels/") + ".rels"];
    const target = rels ? deep(xml.parse(rels) as N[], "Relationship").map((r) => String((r[":@"] as N)["@_Target"])).find((t) => /notesSlide\d+\.xml$/.test(t)) : undefined;
    return target ? files[`ppt/notesSlides/${target.split("/").pop()}`] : undefined;
  };
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = [];
  slides.forEach((name, idx) => {
    const tree = xml.parse(files[name]!) as N[]; const lines: string[] = [`Slide ${idx + 1}`];
    for (const p of deep(tree, "a:p")) { const s = textOf(kids(p)).replace(/\s+/g, " ").trim(); if (s) lines.push(s); }
    for (const tbl of deep(tree, "a:tbl")) {
      const rows = find(kids(tbl), "a:tr").map((tr) => find(kids(tr), "a:tc").map((tc) => textOf(kids(tc)).replace(/\s+/g, " ").trim()));
      if (rows.length >= 2) tables.push({ page_start: idx + 1, page_end: idx + 1, caption: `Slide ${idx + 1} table`, header: rows[0]!, rows: rows.slice(1, MAX_ROWS + 1), bbox: null, confidence: 1 });
    }
    const nt = notesOf(name); if (nt) { const ns = deep(xml.parse(nt) as N[], "a:p").map((p) => textOf(kids(p)).replace(/\s+/g, " ").trim()).filter(Boolean).filter((s) => !/^\d+$/.test(s)); if (ns.length) lines.push("Speaker notes: " + ns.join(" ")); }
    const text = lines.join("\n"); pages.push({ pageNo: idx + 1, mode: "digital", text, lines: text.split("\n").map((t) => ({ t, x: 0, y: 0, w: 0, h: 10 })), flags: {} });
  });
  return { pages: pages.length ? pages : [{ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} }], tables, warnings: [] };
}

// ───────── XLSX / CSV ─────────
const colIndex = (ref: string) => { const m = /^([A-Z]+)/.exec(ref)!; let n = 0; for (const c of m[1]!) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };
function gridToTable(name: string, grid: string[][], page: number, warnings: string[]): Extracted["tables"][number] | null {
  const rows = grid.filter((r) => r.some((c) => c !== "")); if (rows.length < 1) return null;
  const width = Math.min(MAX_COLS, rows.reduce((w, r) => Math.max(w, r.length), 0));   // spreading 100k+ rows into Math.max overflows the stack
  let norm = rows.map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? "").trim()));
  if (norm.length > MAX_ROWS + 1) { warnings.push(`sheet “${name}” truncated to ${MAX_ROWS} rows`); norm = norm.slice(0, MAX_ROWS + 1); }
  const header = norm[0]!.map((h, i) => h || `col${i + 1}`);
  return { page_start: page, page_end: page, caption: name, header, rows: norm.slice(1), bbox: null, confidence: 1 };
}
/** How each cell style displays a number. Without this a date reads as "45658" and 34.8% as "0.348": a wrong value shown to the user. */
function cellFormats(styles: string | undefined): ("date" | "percent" | undefined)[] {
  if (!styles) return [];
  const tree = xml.parse(styles) as N[];
  const custom = new Map(deep(tree, "numFmt").map((n) => [Number((n[":@"] as N)["@_numFmtId"]), String((n[":@"] as N)["@_formatCode"])]));
  return find(kids(deep(tree, "cellXfs")[0] ?? {}), "xf").map((x) => {
    const id = Number((x[":@"] as N)?.["@_numFmtId"] ?? 0);
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    if (id === 9 || id === 10 || code.includes("%")) return "percent";
    return (id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code) ? "date" : undefined;
  });
}
function excelDate(serial: number, date1904: boolean): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round((serial + (date1904 ? 1462 : 0)) * 1440) * 60_000);
  if (Number.isNaN(d.getTime())) return String(serial);
  return d.toISOString().slice(0, serial % 1 ? 16 : 10).replace("T", " ");
}
export function extractXlsx(b: Buffer): Extracted {
  const files = unzipText(b, (n) => n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || n === "xl/sharedStrings.xml" || n === "xl/styles.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const formats = cellFormats(files["xl/styles.xml"]);
  const shared: string[] = files["xl/sharedStrings.xml"] ? deep(xml.parse(files["xl/sharedStrings.xml"]) as N[], "si").map((si) => textOf(kids(si))) : [];
  const wb = xml.parse(files["xl/workbook.xml"]!) as N[]; const rels = xml.parse(files["xl/_rels/workbook.xml.rels"] ?? "<r/>") as N[];
  const relTarget = new Map(deep(rels, "Relationship").map((r) => [(r[":@"] as N)["@_Id"] as string, (r[":@"] as N)["@_Target"] as string]));
  const date1904 = ["1", "true"].includes(String((deep(wb, "workbookPr")[0]?.[":@"] as N | undefined)?.["@_date1904"]));
  const sheets = deep(wb, "sheet").map((s) => ({ name: (s[":@"] as N)["@_name"] as string, rid: (s[":@"] as N)["@_r:id"] as string, state: (s[":@"] as N)["@_state"] as string | undefined }));
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = [];
  sheets.forEach((sh, i) => {
    const target = relTarget.get(sh.rid)?.replace(/^\/?(xl\/)?/, "xl/"); const src = target && files[target]; if (!src) return;
    const grid: string[][] = [];
    // Rows are taken in document order. The row NUMBER is never used as an index: one cell claiming row 4,000,000,000 would stall the worker,
    // and blank rows are dropped anyway.
    for (const row of deep(xml.parse(src) as N[], "row")) {
      const cells: string[] = []; grid.push(cells);
      for (const c of find(kids(row), "c")) {
        const at = c[":@"] as N; const ci = colIndex(at["@_r"] as string); if (ci >= MAX_COLS) continue; const t = at["@_t"] as string | undefined;
        const v = textOf(kids(find(kids(c), "v")[0] ?? {})); let val = v;
        if (t === "s") val = shared[Number(v)] ?? ""; else if (t === "inlineStr") val = textOf(kids(find(kids(c), "is")[0] ?? {})); else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
        else if (v !== "" && !Number.isNaN(Number(v))) {
          const n = Number(v), fmt = formats[Number(at["@_s"] ?? 0)];
          val = fmt === "date" && n > 0 ? excelDate(n, date1904) : fmt === "percent" ? `${Number((n * 100).toPrecision(12))}%` : String(Number(n.toPrecision(12)));
        }
        cells[ci] = val;
      }
    }
    const tb = gridToTable(sh.name, grid.map((r) => Array.from(r, (x) => x ?? "")), i + 1, warnings); if (!tb) return;
    tables.push(tb);
    const preview = [`Sheet: ${sh.name}${sh.state && sh.state !== "visible" ? " (hidden sheet)" : ""}`, tb.header.join(" | "), ...tb.rows.slice(0, 8).map((r) => r.join(" | "))].join("\n");
    pages.push({ pageNo: i + 1, mode: "digital", text: preview, lines: [], flags: sh.state && sh.state !== "visible" ? { hidden_sheet: true } : {} });
  });
  return { pages: pages.length ? pages : [{ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} }], tables, warnings };
}
export function parseCsv(text: string): string[][] {
  const first = text.split("\n", 1)[0] ?? ""; const delim = [",", ";", "\t", "|"].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"' && cur === "") q = true; else if (ch === delim) { row.push(cur); cur = ""; }   // a quote inside a field (5" pipe) is just a character
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; if (rows.length > MAX_ROWS + 1) break; }
    else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
export function extractCsv(text: string, name: string): Extracted {
  const warnings: string[] = []; const tb = gridToTable(name, parseCsv(text), 1, warnings);
  if (!tb) return { pages: [{ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} }], tables: [], warnings };
  return { pages: [{ pageNo: 1, mode: "digital", text: [tb.header.join(" | "), ...tb.rows.slice(0, 8).map((r) => r.join(" | "))].join("\n"), lines: [], flags: {} }], tables: [tb], warnings };
}

// ───────── HTML / text / code ─────────
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };
/** Removes `open … close` spans in one pass (an unclosed one runs to the end). Lazy regexes go quadratic on files that never close. */
function cut(s: string, open: RegExp, closeOf: (m: RegExpExecArray) => string): string {
  const low = s.toLowerCase(); let out = "", from = 0; open.lastIndex = 0;
  for (let m = open.exec(low); m; m = open.exec(low)) {
    const close = closeOf(m), end = low.indexOf(close, m.index + m[0].length);
    out += s.slice(from, m.index) + " "; from = end < 0 ? s.length : end + close.length; open.lastIndex = from;
  }
  return out + s.slice(from);
}
export function extractHtml(html: string): Extracted {
  // every tag pattern excludes "<" as well as ">", so each one is linear however malformed the input is
  const hidden = (html.match(/<[^<>]+>/g) ?? []).filter((t) => /display\s*:\s*none|visibility\s*:\s*hidden|\shidden(=|\s|\/|>)/i.test(t)).length;
  let s = cut(cut(html, /<(script|style|noscript|template|svg)(?=[\s/>])/g, (m) => `</${m[1]}>`), /<!--/g, () => "-->");
  s = s.replace(/<h([1-6])(?:\s[^<>]*)?>/gi, (_m, n) => `\n\n${"#".repeat(Number(n))} `).replace(/<li[^<>]*>/gi, "\n• ").replace(/<\/(h[1-6]|p|div|tr|section|article|table|ul|ol|br)>|<br\s*\/?>/gi, "\n\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^<>]+>/g, " ");
  s = s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
    const cp = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
  });
  const paras = s.split(/\n{2,}/).map((p) => p.replace(/[ \t]+/g, " ").replace(/\n/g, " ").trim()).filter(Boolean);
  const pages = pageify(paras); if (hidden && pages[0]) pages[0].flags.hidden_html_elements = hidden;
  return { pages: pages.length ? pages : [{ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} }], tables: [], warnings: hidden ? [`${hidden} element(s) styled as hidden are present in the HTML (kept as untrusted text)`] : [] };
}
/** Source code: pages are ~60-line windows so a citation reads "lines 61–120" rather than one giant blob. */
export function extractCode(text: string): Extracted {
  const lines = text.replace(/\r\n?/g, "\n").split("\n"); const pages: NonPdfPage[] = [];
  for (let i = 0; i < lines.length; i += 60) {
    const slice = lines.slice(i, i + 60); const body = slice.join("\n").trimEnd(); if (!body.trim() && pages.length) continue;
    pages.push({ pageNo: pages.length + 1, mode: "digital", text: body, lines: slice.filter((l) => l.trim()).map((t) => ({ t, x: 0, y: 0, w: 0, h: 10 })), flags: { first_line: i + 1, last_line: i + slice.length } });
  }
  return { pages: pages.length ? pages : [{ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} }], tables: [], warnings: [] };
}
export function extractTextual(kind: "txt" | "md", text: string): Extracted { return { pages: textToPages(text).map((p) => ({ ...p, flags: {} })), tables: [], warnings: [] }; }

/** Dispatcher for every non-PDF, non-image kind. Throws on malformed containers (the caller turns that into a clear "corrupt file" error). */
export function extractNonPdf(kind: Exclude<FileKind, "pdf" | "image">, bytes: Buffer, filename: string): Extracted {
  if (kind === "docx") return extractDocx(bytes); if (kind === "pptx") return extractPptx(bytes); if (kind === "xlsx") return extractXlsx(bytes);
  const text = decodeText(bytes) ?? "";
  if (kind === "csv") return extractCsv(text, filename.replace(/\.[^.]+$/, "")); if (kind === "html") return extractHtml(text); if (kind === "code") return extractCode(text);
  return extractTextual(kind, text);
}

export function kindFromExt(ext: string): FileKind {
  if (ext === "pdf") return "pdf"; if (ext === "md" || ext === "markdown") return "md"; if (ext === "txt") return "txt"; if (ext === "csv" || ext === "tsv") return "csv";
  if (ext === "html" || ext === "htm") return "html"; if (ext === "docx" || ext === "pptx" || ext === "xlsx") return ext; if (IMAGE_EXT.has(ext)) return "image"; return "code";
}
