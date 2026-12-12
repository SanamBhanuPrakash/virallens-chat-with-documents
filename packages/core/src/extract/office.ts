// Non-PDF extraction: Office (modern, legacy and OpenDocument), RTF, EPUB, e-mail, notebooks, CSV, HTML and any text file.
// Pure TypeScript/JavaScript, no external binaries. Every parser is bounded (zip-bomb guard, entity refusal, row/size caps),
// keeps tables as tables, and flags hidden content instead of silently indexing it. Uploaded files are untrusted data.
import { unzipSync } from "fflate";
import { textToPages } from "./chunk.js";
import { attr, checkChars, decodeStrict, decodeText, deep, emptyPage, excelDate, find, gridToTable, htmlToParas, kids, linesPage, pageify, parseXml, sheetPage, tagOf, unzipText, zipNames, MAX_COLS, MAX_ROWS, type Extracted, type FileKind, type N, type NonPdfPage } from "./common.js";
import { extractOdp, extractOds, extractOdt } from "./odf.js";
import { extractEml, extractEpub, extractIpynb, extractRtf } from "./textual.js";
import { extractDoc, extractPpt, extractXls, readOle } from "./legacy.js";
import { avifSize, isAvif, MAX_DECODED_PIXELS } from "./image.js";

export { decodeText } from "./common.js";
export type { Extracted, FileKind, NonPdfPage } from "./common.js";

const words = (s: string) => new Set(s.split(" "));
const CODE_EXT = words("py js mjs cjs ts tsx jsx java kt scala c h cc cpp hpp cs go rs rb php swift sql sh bash zsh ps1 bat yaml yml toml ini cfg conf json xml css scss sass less tex r lua pl dart vue svelte gradle properties log diff patch tf proto graphql jsonl ndjson svg");
export const IMAGE_EXT = words("png jpg jpeg webp gif bmp avif");
/** Extensions that share a parser. Macro-enabled files are read the same way; macros are never opened. */
const ALIAS: Record<string, FileKind> = { docx: "docx", docm: "docx", dotx: "docx", pptx: "pptx", pptm: "pptx", ppsx: "pptx", potx: "pptx", xlsx: "xlsx", xlsm: "xlsx", xltx: "xlsx", odt: "odt", ods: "ods", odp: "odp", epub: "epub", doc: "doc", dot: "doc", xls: "xls", xlt: "xls", ppt: "ppt", pps: "ppt", pot: "ppt", rtf: "rtf", eml: "eml", ipynb: "ipynb" };
export const ALLOWED_EXT = new Set(["pdf", "txt", "md", "markdown", "csv", "tsv", "html", "htm", ...Object.keys(ALIAS), ...CODE_EXT, ...IMAGE_EXT]);
export const LEGACY_HINT: Record<string, string> = { pages: "DOCX or PDF", numbers: "XLSX or CSV", key: "PPTX or PDF", xlsb: "XLSX or CSV", msg: "EML or PDF", mobi: "EPUB or PDF", azw3: "EPUB or PDF", heic: "JPG or PNG", heif: "JPG or PNG", tiff: "PNG, JPG or PDF", tif: "PNG, JPG or PDF", jxl: "PNG or JPG", jp2: "PNG or JPG" };
/** Formats that are never text: refused before upload with a clear message. */
const BINARY_EXT = words("exe dll so dylib msi com scr apk ipa iso dmg img zip rar 7z gz tgz bz2 xz zst tar jar war class pyc wasm node mp3 mp4 mov avi mkv wav flac aac ogg m4a webm wmv psd sqlite mdb accdb woff woff2 ttf otf ico bin");
export const extOf = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";

/** May this file name be uploaded? Unknown and missing extensions are allowed; sniffKind then accepts them only if the bytes are text. */
export function isAcceptableName(name: string): boolean {
  const ext = extOf(name);
  return !!name && (ALLOWED_EXT.has(ext) || (!BINARY_EXT.has(ext) && !(ext in LEGACY_HINT)));
}
export function unsupportedMessage(name: string): string {
  const ext = extOf(name);
  if (LEGACY_HINT[ext]) return `.${ext} files are not supported. Save it as ${LEGACY_HINT[ext]} and upload that.`;
  return "This file type is not supported. Supported: PDF, Word, PowerPoint, Excel, OpenDocument, RTF, EPUB, e-mail (.eml), notebooks, CSV, images (PNG, JPG, WebP, GIF, BMP, AVIF) and any text or source-code file. Archives, programs, audio and video cannot be read.";
}

export function mimeForKind(kind: FileKind, ext: string): string {
  switch (kind) {
    case "pdf": return "application/pdf"; case "md": return "text/markdown"; case "csv": return ext === "tsv" ? "text/tab-separated-values" : "text/csv";
    case "docx": return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"; case "pptx": return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    case "xlsx": return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    case "odt": return "application/vnd.oasis.opendocument.text"; case "ods": return "application/vnd.oasis.opendocument.spreadsheet"; case "odp": return "application/vnd.oasis.opendocument.presentation";
    case "doc": return "application/msword"; case "xls": return "application/vnd.ms-excel"; case "ppt": return "application/vnd.ms-powerpoint";
    case "rtf": return "application/rtf"; case "epub": return "application/epub+zip";
    case "image": return ext === "jpg" || ext === "jpeg" ? "image/jpeg" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : ext === "gif" ? "image/gif" : ext === "avif" ? "image/avif" : "image/bmp";
    default: return "text/plain";   // html, svg, e-mail and code are stored as text/plain so a browser can never execute them from storage
  }
}

const isRtf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "{\\rtf";
const ZIP_PART: Partial<Record<FileKind, string>> = { docx: "word/document.xml", pptx: "ppt/presentation.xml", xlsx: "xl/workbook.xml", epub: "META-INF/container.xml", odt: "content.xml", ods: "content.xml", odp: "content.xml" };
const OLE_STREAM: Partial<Record<FileKind, string>> = { doc: "worddocument", xls: "workbook", ppt: "powerpoint document" };
const BINARY_CHARS = /[\u0000-\u0008\u000e-\u001a\u001c-\u001f]/;

/** Content sniffing: the bytes must match the claimed type. Returns null for anything not allowed or mismatched. */
export function sniffKind(b: Buffer, filename: string): FileKind | null {
  const ext = extOf(filename);
  if (!isAcceptableName(filename)) return null;
  if (ext === "pdf") return b.subarray(0, 1024).includes("%PDF-") ? "pdf" : null;
  if (IMAGE_EXT.has(ext)) {
    const png = b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, gif = b.subarray(0, 3).toString() === "GIF";
    const webp = b.subarray(0, 4).toString() === "RIFF" && b.subarray(8, 12).toString() === "WEBP", bmp = b.subarray(0, 2).toString() === "BM";
    if (png || jpg || gif || webp || bmp) return "image";
    const size = isAvif(b) ? avifSize(b) : null;   // AVIF size is bounded here: nothing downstream reads it before decoding
    return size && size.width * size.height <= MAX_DECODED_PIXELS ? "image" : null;
  }
  const alias = ALIAS[ext];
  if (alias && ZIP_PART[alias]) {
    if (b[0] !== 0x50 || b[1] !== 0x4b) return null;                                   // "PK" zip container
    try {
      if (!zipNames(b).has(ZIP_PART[alias]!)) return null;
      if (alias === "odt" || alias === "ods" || alias === "odp") {
        const type = unzipSync(new Uint8Array(b), { filter: (f) => f.name === "mimetype" && f.originalSize < 200 && f.size < 200 }).mimetype;
        if (!type || !Buffer.from(type).toString().startsWith(mimeForKind(alias, ext))) return null;
      }
      return alias;
    } catch { return null; }
  }
  if (alias && OLE_STREAM[alias]) {
    if (alias === "doc" && isRtf(b)) return "rtf";                                      // Word often saves RTF under a .doc name
    try { const names = readOle(b).names; return names.has(OLE_STREAM[alias]!) || (alias === "xls" && names.has("book")) ? alias : null; } catch { return null; }
  }
  if (alias === "rtf") return isRtf(b) ? "rtf" : null;

  // text family
  if (ALLOWED_EXT.has(ext)) {
    const text = decodeText(b); if (text === null || text.includes("\0")) return null;
    if (alias === "eml") return /^(from|to|subject|date|received|message-id|mime-version|content-type|return-path|delivered-to):/im.test(text.slice(0, 65_536)) ? "eml" : null;
    if (alias === "ipynb") return /^\s*\{/.test(text) ? "ipynb" : null;
    if (ext === "md" || ext === "markdown") return "md"; if (ext === "txt") return "txt"; if (ext === "csv" || ext === "tsv") return "csv"; if (ext === "html" || ext === "htm") return "html";
    return "code";
  }
  // unknown or missing extension: strictly valid UTF-8/UTF-16 with no binary bytes, and not a known format in disguise
  if (isRtf(b)) return "rtf";
  const text = decodeStrict(b);
  return text === null || BINARY_CHARS.test(text) || text.startsWith("%PDF-") ? null : "code";
}

const find1 = (n: N | undefined, tag: string) => find(kids(n ?? {}), tag)[0];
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
/** Content controls, smart tags and simple fields only WRAP real paragraphs and runs: splice their children in, or the text is lost. */
const unwrap = (nodes: N[]): N[] => nodes.flatMap((n) => (["w:sdt", "w:sdtContent", "w:smartTag", "w:fldSimple", "w:customXml"].includes(tagOf(n)) ? unwrap(kids(n)) : [n]));

// ───────── DOCX ─────────
export function extractDocx(b: Buffer): Extracted {
  const files = unzipText(b, (n) => n === "word/document.xml" || /^word\/(header|footer)\d*\.xml$/.test(n));
  const doc = parseXml(files["word/document.xml"]!); const body = kids(find(doc, "w:document")[0] ?? {}); const bodyNodes = kids(find(body, "w:body")[0] ?? {});
  const paras: string[] = []; const tables: Extracted["tables"] = []; let hidden = 0, charCount = 0;
  const vanish = (n: N) => deep(kids(n), "w:vanish").length > 0;     // hidden runs: excluded and reported, never silently indexed
  const paraText = (p: N): string => { let s = ""; for (const r of unwrap(kids(p))) { if (tagOf(r) === "w:r" || tagOf(r) === "w:hyperlink" || tagOf(r) === "w:ins") { if (tagOf(r) === "w:r" && vanish(find(kids(r), "w:rPr")[0] ?? {})) { hidden++; continue; } s += textOf(tagOf(r) === "w:r" ? [r] : kids(r)); } } return s; };
  for (const n of unwrap(bodyNodes)) {
    const t = tagOf(n);
    if (t === "w:p") {
      const ppr = find1(n, "w:pPr"); const style = attr(find1(ppr, "w:pStyle"), "w:val"); const isList = deep(kids(ppr ?? {}), "w:numPr").length > 0;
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
  if (!pages.length) pages.push(emptyPage());
  if (hidden) { warnings.push(`${hidden} hidden text run(s) were excluded`); pages[0]!.flags.hidden_text_excluded_runs = hidden; }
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
    const target = rels ? deep(parseXml(rels), "Relationship").map((r) => attr(r, "Target") ?? "").find((t) => /notesSlide\d+\.xml$/.test(t)) : undefined;
    return target ? files[`ppt/notesSlides/${target.split("/").pop()}`] : undefined;
  };
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = [];
  slides.forEach((name, idx) => {
    const tree = parseXml(files[name]!); const lines: string[] = [`Slide ${idx + 1}`];
    for (const p of deep(tree, "a:p")) { const s = textOf(kids(p)).replace(/\s+/g, " ").trim(); if (s) lines.push(s); }
    for (const tbl of deep(tree, "a:tbl")) {
      const rows = find(kids(tbl), "a:tr").map((tr) => find(kids(tr), "a:tc").map((tc) => textOf(kids(tc)).replace(/\s+/g, " ").trim()));
      if (rows.length >= 2) tables.push({ page_start: idx + 1, page_end: idx + 1, caption: `Slide ${idx + 1} table`, header: rows[0]!, rows: rows.slice(1, MAX_ROWS + 1), bbox: null, confidence: 1 });
    }
    const nt = notesOf(name); if (nt) { const ns = deep(parseXml(nt), "a:p").map((p) => textOf(kids(p)).replace(/\s+/g, " ").trim()).filter(Boolean).filter((s) => !/^\d+$/.test(s)); if (ns.length) lines.push("Speaker notes: " + ns.join(" ")); }
    pages.push(linesPage(idx + 1, lines.join("\n")));
  });
  return { pages: pages.length ? pages : [emptyPage()], tables, warnings: [] };
}

// ───────── XLSX / CSV ─────────
const colIndex = (ref: string) => { const m = /^([A-Z]+)/.exec(ref)!; let n = 0; for (const c of m[1]!) n = n * 26 + (c.charCodeAt(0) - 64); return n - 1; };
/** How each cell style displays a number. Without this a date reads as "45658" and 34.8% as "0.348": a wrong value shown to the user. */
function cellFormats(styles: string | undefined): ("date" | "percent" | undefined)[] {
  if (!styles) return [];
  const tree = parseXml(styles);
  const custom = new Map(deep(tree, "numFmt").map((n) => [Number(attr(n, "numFmtId")), attr(n, "formatCode") ?? ""]));
  return find(kids(deep(tree, "cellXfs")[0] ?? {}), "xf").map((x) => {
    const id = Number(attr(x, "numFmtId") ?? 0);
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    if (id === 9 || id === 10 || code.includes("%")) return "percent";
    return (id >= 14 && id <= 17) || id === 22 || /[dy]/i.test(code) ? "date" : undefined;
  });
}
export function extractXlsx(b: Buffer): Extracted {
  const files = unzipText(b, (n) => n === "xl/workbook.xml" || n === "xl/_rels/workbook.xml.rels" || n === "xl/sharedStrings.xml" || n === "xl/styles.xml" || /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
  const formats = cellFormats(files["xl/styles.xml"]);
  const shared: string[] = files["xl/sharedStrings.xml"] ? deep(parseXml(files["xl/sharedStrings.xml"]), "si").map((si) => textOf(kids(si))) : [];
  const wb = parseXml(files["xl/workbook.xml"]!); const rels = parseXml(files["xl/_rels/workbook.xml.rels"] ?? "<r/>");
  const relTarget = new Map(deep(rels, "Relationship").map((r) => [attr(r, "Id")!, attr(r, "Target")!]));
  const date1904 = ["1", "true"].includes(attr(deep(wb, "workbookPr")[0], "date1904") ?? "");
  const sheets = deep(wb, "sheet").map((s) => ({ name: attr(s, "name")!, rid: attr(s, "r:id")!, state: attr(s, "state") }));
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = []; let chars = 0;
  sheets.forEach((sh, i) => {
    const target = relTarget.get(sh.rid)?.replace(/^\/?(xl\/)?/, "xl/"); const src = target && files[target]; if (!src) return;
    const grid: string[][] = [];
    // Rows are taken in document order. The row NUMBER is never used as an index: one cell claiming row 4,000,000,000 would stall the worker,
    // and blank rows are dropped anyway.
    for (const row of deep(parseXml(src), "row")) {
      const cells: string[] = []; grid.push(cells);
      for (const c of find(kids(row), "c")) {
        const ci = colIndex(attr(c, "r")!); if (ci >= MAX_COLS) continue; const t = attr(c, "t");
        const v = textOf(kids(find1(c, "v") ?? {})); let val = v;
        if (t === "s") val = shared[Number(v)] ?? ""; else if (t === "inlineStr") val = textOf(kids(find1(c, "is") ?? {})); else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
        else if (t !== "str" && v !== "" && !Number.isNaN(Number(v))) {
          const n = Number(v), fmt = formats[Number(attr(c, "s") ?? 0)];
          val = fmt === "date" && n > 0 ? excelDate(n, date1904) : fmt === "percent" ? `${Number((n * 100).toPrecision(12))}%` : String(Number(n.toPrecision(12)));
        }
        cells[ci] = val; chars += val.length; checkChars(chars);   // one long shared string can be referenced by every cell
      }
    }
    const tb = gridToTable(sh.name, grid.map((r) => Array.from(r, (x) => x ?? "")), i + 1, warnings); if (!tb) return;
    tables.push(tb); pages.push(sheetPage(i + 1, sh.name, tb, !!sh.state && sh.state !== "visible"));
  });
  return { pages: pages.length ? pages : [emptyPage()], tables, warnings };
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
  if (!tb) return { pages: [emptyPage()], tables: [], warnings };
  return { pages: [{ pageNo: 1, mode: "digital", text: [tb.header.join(" | "), ...tb.rows.slice(0, 8).map((r) => r.join(" | "))].join("\n"), lines: [], flags: {} }], tables: [tb], warnings };
}

// ───────── HTML / text / code ─────────
export function extractHtml(html: string): Extracted {
  const { paras, hidden } = htmlToParas(html);
  const pages = pageify(paras); if (hidden && pages[0]) pages[0].flags.hidden_html_elements = hidden;
  return { pages: pages.length ? pages : [emptyPage()], tables: [], warnings: hidden ? [`${hidden} element(s) styled as hidden are present in the HTML (kept as untrusted text)`] : [] };
}
/** Source code: pages are ~60-line windows so a citation reads "lines 61–120" rather than one giant blob. */
export function extractCode(text: string): Extracted {
  checkChars(text.length);
  const lines = text.replace(/\r\n?/g, "\n").split("\n"); const pages: NonPdfPage[] = [];
  for (let i = 0; i < lines.length; i += 60) {
    const slice = lines.slice(i, i + 60); const body = slice.join("\n").trimEnd(); if (!body.trim() && pages.length) continue;
    pages.push({ pageNo: pages.length + 1, mode: "digital", text: body, lines: slice.filter((l) => l.trim()).map((t) => ({ t, x: 0, y: 0, w: 0, h: 10 })), flags: { first_line: i + 1, last_line: i + slice.length } });
  }
  return { pages: pages.length ? pages : [emptyPage()], tables: [], warnings: [] };
}
export function extractTextual(kind: "txt" | "md", text: string): Extracted { checkChars(text.length); return { pages: textToPages(text).map((p) => ({ ...p, flags: {} })), tables: [], warnings: [] }; }

/** Dispatcher for every non-PDF, non-image kind. Throws on malformed containers (the caller turns that into a clear "corrupt file" error). */
export function extractNonPdf(kind: Exclude<FileKind, "pdf" | "image">, bytes: Buffer, filename: string): Extracted {
  switch (kind) {
    case "docx": return extractDocx(bytes); case "pptx": return extractPptx(bytes); case "xlsx": return extractXlsx(bytes);
    case "odt": return extractOdt(bytes); case "ods": return extractOds(bytes); case "odp": return extractOdp(bytes);
    case "doc": return extractDoc(bytes); case "xls": return extractXls(bytes); case "ppt": return extractPpt(bytes);
    case "epub": return extractEpub(bytes); case "eml": return extractEml(bytes);
    case "rtf": return extractRtf(bytes.toString("latin1"));
    default: {
      const text = decodeText(bytes) ?? "";
      if (kind === "ipynb") return extractIpynb(text);
      if (kind === "csv") return extractCsv(text, filename.replace(/\.[^.]+$/, ""));
      if (kind === "html") return extractHtml(text);
      // inline data: payloads (images embedded in SVG, CSS, JSON) are noise that would swamp retrieval
      if (kind === "code") return extractCode(text.replace(/data:[^"'\s),]{0,100},[A-Za-z0-9+/=]{500,}/g, "data:[embedded data omitted]"));
      return extractTextual(kind, text);
    }
  }
}

export function kindFromExt(ext: string): FileKind {
  if (ext === "pdf") return "pdf"; if (ext === "md" || ext === "markdown") return "md"; if (ext === "txt") return "txt"; if (ext === "csv" || ext === "tsv") return "csv";
  if (ext === "html" || ext === "htm") return "html"; if (ALIAS[ext]) return ALIAS[ext]!; if (IMAGE_EXT.has(ext)) return "image"; return "code";
}
