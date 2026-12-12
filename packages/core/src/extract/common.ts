// Shared types, resource limits and hardened zip/XML/HTML helpers for every non-PDF parser.
import { unzipSync } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { textToPages, type ChunkPage, type ChunkTable } from "./chunk.js";

export type FileKind = "pdf" | "txt" | "md" | "code" | "csv" | "html" | "docx" | "pptx" | "xlsx" | "odt" | "ods" | "odp" | "rtf" | "epub" | "eml" | "ipynb" | "doc" | "xls" | "ppt" | "image";
export type NonPdfPage = ChunkPage & { flags: Record<string, unknown> };
export type Extracted = { pages: NonPdfPage[]; tables: (ChunkTable & { confidence: number })[]; warnings: string[] };

// Parsing XML costs ~25–40× its size in memory, so BOTH the decompressed bytes and the element count of the parts we read are bounded.
export const MAX_UNZIPPED = 40 * 1024 * 1024, MAX_XML_TAGS = 2_000_000, MAX_ROWS = 5000, MAX_COLS = 60;
export const MAX_ZIP_PARTS = 5000, MAX_CHARS = 5_000_000;
export const tooLarge = (msg: string) => Object.assign(new Error(msg), { extractCode: "too_large" });
export const checkChars = (n: number) => { if (n > MAX_CHARS) throw tooLarge("This file has too much text to process. Split it into smaller files."); };

// ───────── XML ─────────
// parseTagValue MUST stay off: it rewrites text, so "1.50" would be read as 1.5 and "007" as 7. htmlEntities decodes numeric references.
const parser = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text", trimValues: false, processEntities: true, parseTagValue: false, htmlEntities: true });
export type N = Record<string, any>;
export const parseXml = (s: string) => parser.parse(s) as N[];
export const tagOf = (n: N) => Object.keys(n).find((k) => k !== ":@" && k !== "#text") ?? "#text";
export const kids = (n: N): N[] => { const v = n[tagOf(n)]; return Array.isArray(v) ? (v as N[]) : []; };
export const attr = (n: N | undefined, name: string): string | undefined => { const v = (n?.[":@"] as N | undefined)?.[`@_${name}`]; return v === undefined ? undefined : String(v); };
export const find = (nodes: N[], tag: string): N[] => nodes.filter((n) => tagOf(n) === tag);
export const deep = (nodes: N[], tag: string, acc: N[] = []): N[] => { for (const n of nodes) { if (tagOf(n) === tag) acc.push(n); deep(kids(n), tag, acc); } return acc; };

// ───────── zip ─────────
/** Entry names only; decompresses NOTHING. */
export function zipNames(b: Buffer): Set<string> {
  const names = new Set<string>();
  unzipSync(new Uint8Array(b), { filter: (f) => { names.add(f.name); return false; } });
  return names;
}
/** Decompresses only the picked parts, as text. Bounded in bytes, part count and element count; entity declarations are refused outright. */
export function unzipText(b: Buffer, pick: (name: string) => boolean): Record<string, string> {
  let total = 0, tags = 0, parts = 0;
  // fflate never writes past the declared size, so declared sizes bound memory. The compressed size is charged too: stored entries copy it.
  const files = unzipSync(new Uint8Array(b), { filter: (f) => {
    if (!pick(f.name)) return false;
    total += Math.max(f.originalSize, f.size);
    if (total > MAX_UNZIPPED) throw tooLarge("This file is too large when decompressed. Split it into smaller files.");
    if (++parts > MAX_ZIP_PARTS) throw tooLarge("This file has too many parts to process. Split it into smaller files.");
    return true;
  } });
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) {
    for (let i = 0; i < v.length; i++) if (v[i] === 0x3c && ++tags > MAX_XML_TAGS) throw tooLarge("This file has too many elements to process. Split it into smaller files.");
    const s = new TextDecoder().decode(v);
    if (/<!ENTITY/i.test(s)) throw new Error("XML entity declarations are not allowed");
    out[k] = s;
  }
  return out;
}

// ───────── pages and tables ─────────
export const emptyPage = (): NonPdfPage => ({ pageNo: 1, mode: "digital", text: "", lines: [], flags: {} });
export const linesPage = (pageNo: number, text: string, flags: Record<string, unknown> = {}): NonPdfPage => ({ pageNo, mode: "digital", text, lines: text.split("\n").filter((l) => l.trim()).map((t) => ({ t, x: 0, y: 0, w: 0, h: 10 })), flags });
export const pageify = (paras: string[]): NonPdfPage[] => {
  const text = paras.join("\n\n"); checkChars(text.length);
  return textToPages(text).map((p) => ({ ...p, flags: {} }));
};
export function gridToTable(name: string, grid: string[][], page: number, warnings: string[]): Extracted["tables"][number] | null {
  const rows = grid.filter((r) => r.some((c) => c !== "")); if (rows.length < 1) return null;
  const width = Math.min(MAX_COLS, rows.reduce((w, r) => Math.max(w, r.length), 0));   // spreading 100k+ rows into Math.max overflows the stack
  let norm = rows.map((r) => Array.from({ length: width }, (_, i) => (r[i] ?? "").trim()));
  if (norm.length > MAX_ROWS + 1) { warnings.push(`sheet “${name}” truncated to ${MAX_ROWS} rows`); norm = norm.slice(0, MAX_ROWS + 1); }
  const header = norm[0]!.map((h, i) => h || `col${i + 1}`);
  return { page_start: page, page_end: page, caption: name, header, rows: norm.slice(1), bbox: null, confidence: 1 };
}
/** The page shown for one spreadsheet sheet: its name, header and first rows. */
export function sheetPage(pageNo: number, name: string, tb: Extracted["tables"][number], hidden: boolean): NonPdfPage {
  const text = [`Sheet: ${name}${hidden ? " (hidden sheet)" : ""}`, tb.header.join(" | "), ...tb.rows.slice(0, 8).map((r) => r.join(" | "))].join("\n");
  return { pageNo, mode: "digital", text, lines: [], flags: hidden ? { hidden_sheet: true } : {} };
}
export function excelDate(serial: number, date1904: boolean): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round((serial + (date1904 ? 1462 : 0)) * 1440) * 60_000);
  if (Number.isNaN(d.getTime())) return String(serial);
  return d.toISOString().slice(0, serial % 1 ? 16 : 10).replace("T", " ");
}

// ───────── HTML ─────────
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
/** Markup to paragraphs. Nothing is executed or fetched: scripts, styles and comments are dropped, every other tag is stripped. */
export function htmlToParas(html: string, dropHead = false): { paras: string[]; hidden: number } {
  // every tag pattern excludes "<" as well as ">", so each one is linear however malformed the input is
  const hidden = (html.match(/<[^<>]+>/g) ?? []).filter((t) => /display\s*:\s*none|visibility\s*:\s*hidden|\shidden(=|\s|\/|>)/i.test(t)).length;
  const blocks = dropHead ? /<(script|style|noscript|template|svg|head)(?=[\s/>])/g : /<(script|style|noscript|template|svg)(?=[\s/>])/g;
  let s = cut(cut(html, blocks, (m) => `</${m[1]}>`), /<!--/g, () => "-->");
  s = s.replace(/<h([1-6])(?:\s[^<>]*)?>/gi, (_m, n) => `\n\n${"#".repeat(Number(n))} `).replace(/<li[^<>]*>/gi, "\n• ").replace(/<\/(h[1-6]|p|div|tr|section|article|table|ul|ol|br)>|<br\s*\/?>/gi, "\n\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^<>]+>/g, " ");
  s = s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
    const cp = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
  });
  return { paras: s.split(/\n{2,}/).map((p) => p.replace(/[ \t]+/g, " ").replace(/\n/g, " ").trim()).filter(Boolean), hidden };
}

// ───────── text decoding ─────────
function utf16(b: Buffer): string | null {
  const le = b[0] === 0xff && b[1] === 0xfe, be = b[0] === 0xfe && b[1] === 0xff;
  if (!le && !be) return null;
  const body = Buffer.from(b.subarray(2, b.length - (b.length % 2)));
  if (be) body.swap16();
  return new TextDecoder("utf-16le").decode(body);
}
/** UTF-8, or UTF-16 with a byte-order mark. Null for anything else. */
export function decodeStrict(b: Buffer): string | null {
  const wide = utf16(b); if (wide !== null) return wide;
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return null; }
}
/** As above, falling back to Windows-1252 for legacy-encoded text. */
export function decodeText(b: Buffer): string | null {
  const s = decodeStrict(b); if (s !== null) return s;
  try { return new TextDecoder("windows-1252").decode(b); } catch { return null; }
}
