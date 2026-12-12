// Legacy binary Office (.doc .xls .ppt), pure JavaScript. The OLE container is read here with cycle and bounds checks; only the
// format's own streams are touched, so macros and embedded objects are never opened.
import { createRequire } from "node:module";
import { checkChars, emptyPage, excelDate, gridToTable, linesPage, pageify, sheetPage, tooLarge, MAX_COLS, MAX_ROWS, type Extracted, type NonPdfPage } from "./common.js";

const bad = (msg = "damaged file") => new Error(msg);

// ───────── OLE / Compound File container ─────────
const END = 0xfffffffa;   // sector numbers from here up are markers, not sectors
export const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** Streams that sit directly under the root (an embedded object's streams sit deeper and are not returned). */
export function readOle(b: Buffer): { names: Set<string>; stream: (name: string) => Buffer | undefined } {
  if (b.length < 512 || !b.subarray(0, 8).equals(OLE_MAGIC)) throw bad("not an OLE file");
  const shift = b.readUInt16LE(30); if (shift !== 9 && shift !== 12) throw bad();
  const size = 1 << shift, sectors = Math.ceil(b.length / size), perSector = size / 4;
  const sector = (n: number) => { const at = (n + 1) * size; if (n >= END || at >= b.length) throw bad(); return b.subarray(at, at + size); };
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const s = b.readUInt32LE(76 + i * 4); if (s < END) fatSectors.push(s); }
  for (let s = b.readUInt32LE(68), hops = 0; s < END; hops++) {
    if (hops > sectors) throw bad("cyclic chain");
    const d = sector(s); if (d.length < size) throw bad();
    for (let i = 0; i < perSector - 1; i++) { const v = d.readUInt32LE(i * 4); if (v < END) fatSectors.push(v); }
    if (fatSectors.length > sectors) throw bad();
    s = d.readUInt32LE(size - 4);
  }
  const fat: number[] = [];
  for (const s of fatSectors) { const d = sector(s); for (let i = 0; i + 4 <= d.length; i += 4) fat.push(d.readUInt32LE(i)); if (fat.length > sectors + perSector) break; }
  const chain = (start: number, table: number[], limit: number) => {
    const out: number[] = [];
    for (let s = start; s < END; s = table[s] ?? 0xfffffffe) { if (out.length >= limit) throw bad("cyclic chain"); out.push(s); }
    return out;
  };
  const read = (start: number, length?: number) => {
    const data = Buffer.concat(chain(start, fat, sectors).map(sector));
    return length === undefined ? data : data.subarray(0, length);
  };
  const dir = read(b.readUInt32LE(48)); const count = Math.floor(dir.length / 128); if (!count) throw bad();
  const entry = (i: number) => {
    const o = i * 128, len = Math.min(64, dir.readUInt16LE(o + 64));
    return { name: dir.toString("utf16le", o, o + Math.max(0, len - 2)), type: dir[o + 66]!, left: dir.readUInt32LE(o + 68), right: dir.readUInt32LE(o + 72), child: dir.readUInt32LE(o + 76), start: dir.readUInt32LE(o + 116), size: dir.readUInt32LE(o + 120) };
  };
  const root = entry(0);
  const found = new Map<string, ReturnType<typeof entry>>(); const seen = new Set<number>();
  const todo = [root.child];
  while (todo.length) {
    const i = todo.pop()!; if (i >= count || seen.has(i)) continue; seen.add(i);
    const e = entry(i); if (e.type === 2) found.set(e.name.toLowerCase(), e);
    todo.push(e.left, e.right);
  }
  let mini: Buffer | undefined, miniFat: number[] | undefined;
  return {
    names: new Set(found.keys()),
    stream(name) {
      const e = found.get(name.toLowerCase()); if (!e) return undefined;
      if (e.size > b.length) throw bad();
      if (e.size >= 4096) return read(e.start, e.size);
      if (!mini) {
        mini = root.size ? read(root.start, Math.min(root.size, b.length)) : Buffer.alloc(0);
        const table = read(b.readUInt32LE(60)); miniFat = [];
        for (let i = 0; i + 4 <= table.length; i += 4) miniFat.push(table.readUInt32LE(i));
      }
      return Buffer.concat(chain(e.start, miniFat!, Math.ceil(mini.length / 64) + 1).map((s) => mini!.subarray(s * 64, s * 64 + 64))).subarray(0, e.size);
    },
  };
}

// ───────── Word 97–2003 (.doc), [MS-DOC] ─────────
const SPRM_SIZE = [1, 1, 2, 4, 2, 2, 0, 3];
/** Calls `on` for every property modifier in a grpprl. */
function sprms(g: Buffer, on: (op: number, value: number) => void) {
  for (let i = 0; i + 2 < g.length;) {
    const op = g.readUInt16LE(i); i += 2;
    let len = SPRM_SIZE[op >>> 13]!;
    if (!len) { if (op === 0xd608 && i + 2 <= g.length) { len = g.readUInt16LE(i) - 1; i += 2; } else len = g[i++]!; }
    on(op, g[i] ?? 0);
    i += Math.max(0, len);
  }
}
/** Every 512-byte property page listed by a PlcBte, as runs of file offsets with their raw properties. */
function propertyRuns(wd: Buffer, table: Buffer, fc: number, lcb: number, para: boolean, on: (from: number, to: number, props: Buffer) => void) {
  const n = Math.floor((lcb - 4) / 8); if (n <= 0 || fc + lcb > table.length) return;
  let total = 0;
  for (let p = 0; p < n && p < 100_000; p++) {
    const at = (table.readUInt32LE(fc + (n + 1) * 4 + p * 4) & 0x3fffff) * 512; if (at + 512 > wd.length) continue;
    const page = wd.subarray(at, at + 512), runs = page[511]!;
    const step = para ? 13 : 1, offsets = (runs + 1) * 4; if (offsets + runs * step > 511) continue;
    for (let r = 0; r < runs; r++) {
      let o = page[offsets + r * step]! * 2; if (!o) continue;
      if (++total > 500_000) throw tooLarge("This document has too much formatting to process. Save it as DOCX.");
      let len: number;
      if (para) { const cb = page[o]!; if (cb) { len = cb * 2 - 1; o += 1; } else { len = page[o + 1]! * 2; o += 2; } }
      else { len = page[o]!; o += 1; }
      on(page.readUInt32LE(r * 4), page.readUInt32LE((r + 1) * 4), page.subarray(o, o + len));
    }
  }
}

export function extractDoc(b: Buffer): Extracted {
  const ole = readOle(b);
  const wd = ole.stream("WordDocument"); if (!wd || wd.length < 0x1aa || wd.readUInt16LE(0) !== 0xa5ec) throw bad("not a Word document");
  if (wd.readUInt16LE(2) < 0xc1) throw bad("Word 95 and older are not supported");
  const flags = wd.readUInt16LE(0x0a); if (flags & 0x0100) throw bad("password-protected");
  const table = ole.stream(flags & 0x0200 ? "1Table" : "0Table"); if (!table) throw bad();

  // hidden and tracked-deleted runs, and the paragraphs that end a table row or carry a heading style
  const hiddenRuns: [number, number][] = []; const rowEnds = new Set<number>(); const inTable = new Set<number>(); const heading = new Map<number, number>();
  propertyRuns(wd, table, wd.readUInt32LE(0xfa), wd.readUInt32LE(0xfe), false, (from, to, g) => {
    let hide = false; sprms(g, (op, v) => { if ((op === 0x083c || op === 0x0800) && (v === 1 || v === 0x81)) hide = true; });
    if (hide && to > from) hiddenRuns.push([from, to]);
  });
  propertyRuns(wd, table, wd.readUInt32LE(0x102), wd.readUInt32LE(0x106), true, (_from, to, g) => {
    if (g.length < 2) return;
    const style = g.readUInt16LE(0); if (style >= 1 && style <= 9) heading.set(to, style);
    sprms(g.subarray(2), (op, v) => { if (op === 0x2417 && v === 1) rowEnds.add(to); if (op === 0x2416 && v === 1) inTable.add(to); });
  });
  hiddenRuns.sort((a, c) => a[0] - c[0]);
  let merged = 0;   // overlapping runs are joined, so a crafted file cannot make every piece walk the same run many times
  for (const run of hiddenRuns) { const last = hiddenRuns[merged - 1]; if (last && run[0] <= last[1]) last[1] = Math.max(last[1], run[1]); else hiddenRuns[merged++] = run; }
  hiddenRuns.length = merged;

  // Clx → piece table: where each run of characters really lives, in reading order
  const clxAt = wd.readUInt32LE(0x1a2), clx = table.subarray(clxAt, clxAt + wd.readUInt32LE(0x1a6));
  let i = 0; while (clx[i] === 0x01 && i + 3 <= clx.length) i += 3 + clx.readUInt16LE(i + 1);
  if (clx[i] !== 0x02 || i + 5 > clx.length) throw bad();
  const plc = clx.subarray(i + 5, i + 5 + clx.readUInt32LE(i + 1)); const pieces = Math.floor((plc.length - 4) / 12);
  const ccp = (o: number) => wd.readUInt32LE(o);
  const [text, ftn, hdd, atn, edn, txbx] = [ccp(0x4c), ccp(0x50), ccp(0x54), ccp(0x5c), ccp(0x60), ccp(0x64)];
  // main text, footnotes, endnotes and text boxes; page headers and reviewer comments are left out, as for DOCX
  const after = text + ftn + hdd + atn;
  const wanted: [number, number][] = [[0, text + ftn], [after, after + edn + txbx]];

  const paras: string[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = [];
  let line = "", cells: string[] = [], grid: string[][] = [], chars = 0, excluded = 0;
  const fields: boolean[] = [];   // true while inside a field's instruction part, which is not document text
  const endTable = () => {
    if (grid.length >= 2) { const page = Math.max(1, Math.ceil(chars / 2500)); tables.push({ page_start: page, page_end: page, caption: paras[paras.length - 1] && paras[paras.length - 1]!.length < 100 ? paras[paras.length - 1] : undefined, header: grid[0]!.slice(0, MAX_COLS), rows: grid.slice(1, MAX_ROWS + 1).map((r) => r.slice(0, MAX_COLS)), bbox: null, confidence: 1 }); }
    else if (grid.length) paras.push(grid[0]!.join(" | "));
    grid = [];
  };
  const take = (): string => { const s = line.replace(/[ \t]+/g, " ").trim(); line = ""; return s; };
  const paragraph = (end: number) => {
    const s = take(); if (!s) return;
    if (cells.length) { line = `${s} `; return; }   // a paragraph break inside a table cell
    endTable(); const level = heading.get(end); paras.push(level ? `${"#".repeat(Math.min(6, level))} ${s}` : s); chars += s.length;
  };
  const feed = (s: string, pos: number, width: number) => {
    for (let k = 0; k < s.length; k++) {
      const c = s.charCodeAt(k), end = pos + (k + 1) * width;
      if (c === 0x13) { if (fields.push(true) > 64) throw bad("fields are nested too deeply"); } else if (c === 0x14) { if (fields.length) fields[fields.length - 1] = false; } else if (c === 0x15) fields.pop();
      else if (fields.includes(true)) continue;
      else if (c === 0x07) {
        if (rowEnds.has(end)) { if (cells.length) grid.push(cells); cells = []; line = ""; chars += 1; }
        else { cells.push(take()); chars += cells[cells.length - 1]!.length; if (cells.length > 1000) throw bad("table row is too wide"); }
      }
      else if (c === 0x0d) { if (inTable.has(end)) line += " "; else paragraph(end); }   // a break inside a table cell
      else if (c === 0x0c) paragraph(end);
      else if (c === 0x0b) line += " ";
      else if (c === 0x1e) line += "-";
      else if (c >= 0x20 || c === 0x09) line += s[k];
    }
  };
  const latin = new TextDecoder("windows-1252");
  let cursor = 0, total = 0;
  for (let p = 0; p < pieces; p++) {
    const cpStart = plc.readUInt32LE(p * 4), cpEnd = plc.readUInt32LE((p + 1) * 4);
    if (cpStart < cursor || cpEnd < cpStart) throw bad(); cursor = cpEnd;
    const raw = plc.readUInt32LE((pieces + 1) * 4 + p * 8 + 2), packed = (raw & 0x40000000) !== 0;
    const width = packed ? 1 : 2, base = packed ? (raw & 0x3fffffff) / 2 : raw & 0x3fffffff;
    for (const [from, to] of wanted) {
      const a = Math.max(cpStart, from), z = Math.min(cpEnd, to); if (z <= a) continue;
      let start = base + (a - cpStart) * width; const stop = base + (z - cpStart) * width;
      if (stop > wd.length) throw bad();
      total += z - a; checkChars(total);
      const decode = (s: number, e: number) => { if (e > s) feed((packed ? latin : new TextDecoder("utf-16le")).decode(wd.subarray(s, e)), s, width); };
      // first hidden run that could overlap, by binary search
      let lo = 0, hi = hiddenRuns.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (hiddenRuns[mid]![1] <= start) lo = mid + 1; else hi = mid; }
      for (let h = lo; h < hiddenRuns.length && hiddenRuns[h]![0] < stop; h++) {
        const [hs, he] = hiddenRuns[h]!; if (he <= start) continue;
        decode(start, Math.max(start, hs)); start = Math.min(stop, he); excluded++;
      }
      decode(start, stop);
    }
  }
  paragraph(-1); if (cells.length) { grid.push(cells); cells = []; } endTable();
  const pages = pageify(paras); if (!pages.length) pages.push(emptyPage());
  if (excluded) { warnings.push(`${excluded} hidden or deleted text run(s) were excluded`); pages[0]!.flags.hidden_text_excluded_runs = excluded; }
  return { pages, tables, warnings };
}

// ───────── PowerPoint 97–2003 (.ppt), [MS-PPT] ─────────
type Rec = { type: number; instance: number; container: boolean; data: number; end: number };
function recordAt(s: Buffer, o: number, limit = s.length): Rec | null {
  if (o < 0 || o + 8 > limit) return null;
  const vi = s.readUInt16LE(o), end = o + 8 + s.readUInt32LE(o + 4);
  return { type: s.readUInt16LE(o + 2), instance: vi >> 4, container: (vi & 0xf) === 0xf, data: o + 8, end: Math.min(end, limit) };
}
function records(s: Buffer, from: number, to: number): Rec[] {
  const out: Rec[] = [];
  for (let o = from, r = recordAt(s, o, to); r; o = r.end, r = recordAt(s, o, to)) { out.push(r); if (out.length > 500_000) throw bad(); }
  return out;
}
const pptText = (s: Buffer, r: Rec): string | null => {
  const raw = r.type === 0x0fa0 ? s.toString("utf16le", r.data, r.end) : r.type === 0x0fa8 ? s.toString("latin1", r.data, r.end) : null;
  return raw === null ? null : raw.replace(/\r/g, "\n").replace(/\u000b/g, "\n").replace(/[\u0000-\u0008\u000c-\u001f]/g, "").trim();
};
/** All text inside one slide or notes container, in order. */
function containerText(s: Buffer, root: Rec, budget: { records: number }, depth = 0, out: string[] = []): string[] {
  if (depth > 32) throw bad();
  for (const r of records(s, root.data, root.end)) {
    if (--budget.records < 0) throw tooLarge("This presentation has too many elements to process.");
    if (r.container) containerText(s, r, budget, depth + 1, out);
    else { const t = pptText(s, r); if (t) out.push(t); }
  }
  return out;
}

export function extractPpt(b: Buffer): Extracted {
  const ole = readOle(b);
  const doc = ole.stream("PowerPoint Document"), user = ole.stream("Current User");
  if (!doc || !user || user.length < 20) throw bad("not a PowerPoint 97–2003 presentation");
  if (user.readUInt32LE(12) !== 0xe391c05f) throw bad("password-protected");
  // Saves are incremental: old, deleted slides stay in the stream. Only what the latest edit's persist directory points at is current.
  const persist = new Map<number, number>(); let docRef = 0;
  for (let at = user.readUInt32LE(16), hops = 0; hops < 10_000; hops++) {
    const edit = recordAt(doc, at); if (!edit || edit.type !== 0x0ff5 || edit.end - edit.data < 20) throw bad();
    if (!docRef) docRef = doc.readUInt32LE(edit.data + 16);
    const dir = recordAt(doc, doc.readUInt32LE(edit.data + 12)); if (!dir || dir.type !== 0x1772) throw bad();
    for (let p = dir.data; p + 4 <= dir.end;) {
      const head = doc.readUInt32LE(p), first = head & 0xfffff, n = head >>> 20; p += 4;
      for (let k = 0; k < n && p + 4 <= dir.end; k++, p += 4) { if (!persist.has(first + k)) persist.set(first + k, doc.readUInt32LE(p)); if (persist.size > 100_000) throw bad(); }
    }
    const previous = doc.readUInt32LE(edit.data + 8);
    if (!previous) break; if (previous >= at) throw bad("cyclic chain"); at = previous;
  }
  const object = (ref: number) => { const at = persist.get(ref); return at === undefined ? null : recordAt(doc, at); };
  const root = object(docRef); if (!root || root.type !== 0x03e8) throw bad();
  const slides: { ref: number; id: number; outline: string[] }[] = []; const noteRefs: number[] = [];
  for (const list of records(doc, root.data, root.end)) {
    if (list.type !== 0x0ff0 || (list.instance !== 0 && list.instance !== 2)) continue;   // 1 = master templates
    for (const r of records(doc, list.data, list.end)) {
      if (r.type === 0x03f3 && r.end - r.data >= 16) { if (list.instance === 0) slides.push({ ref: doc.readUInt32LE(r.data), id: doc.readUInt32LE(r.data + 12), outline: [] }); else noteRefs.push(doc.readUInt32LE(r.data)); }
      else if (list.instance === 0 && slides.length) { const t = pptText(doc, r); if (t) slides[slides.length - 1]!.outline.push(t); }
    }
    if (slides.length > 5000 || noteRefs.length > 5000) throw Object.assign(new Error("This presentation has too many slides."), { extractCode: "too_large" });
  }
  const notes = new Map<number, string>(); let total = 0;
  const seen = new Set<number>(); const budget = { records: 1_000_000 };
  const textOfRef = (ref: number, type: number) => {
    const c = object(ref); if (!c || c.type !== type || seen.has(c.data)) return null; seen.add(c.data);
    const t = containerText(doc, c, budget); total += t.reduce((n, x) => n + x.length, 0); checkChars(total); return { c, t };
  };
  for (const ref of noteRefs) {
    const got = textOfRef(ref, 0x03f0); if (!got) continue;
    const atom = records(doc, got.c.data, got.c.end).find((r) => r.type === 0x03f1);
    const spoken = got.t.filter((x) => x !== "*" && !/^\d+$/.test(x)).join(" ").replace(/\s+/g, " ").trim();
    if (atom && spoken) notes.set(doc.readUInt32LE(atom.data), spoken);
  }
  const pages: NonPdfPage[] = slides.map((s, i) => {
    const own = textOfRef(s.ref, 0x03ee)?.t ?? [];
    total += s.outline.reduce((n, x) => n + x.length, 0); checkChars(total);
    const lines = [`Slide ${i + 1}`, ...s.outline, ...own.filter((x) => x !== "*")];
    if (notes.has(s.id)) lines.push(`Speaker notes: ${notes.get(s.id)}`);
    return linesPage(i + 1, lines.join("\n"));
  });
  return { pages: pages.length ? pages : [emptyPage()], tables: [], warnings: [] };
}

// ───────── Excel 95–2003 (.xls) ─────────
const MAX_XLS_BYTES = 20 * 1024 * 1024;   // SheetJS parses the whole workbook at once
/** SheetJS is the official CDN build (0.20.3), NOT the abandoned npm "xlsx" 0.18.5. Loaded only when a workbook is actually read. */
const sheetjs = () => createRequire(import.meta.url)("xlsx") as typeof import("xlsx");

export function extractXls(b: Buffer): Extracted {
  if (b.length > MAX_XLS_BYTES) throw Object.assign(new Error("This .xls file is too large. Save it as XLSX or split it."), { extractCode: "too_large" });
  const ole = readOle(b);
  const book = ole.stream("Workbook") ?? ole.stream("Book"); if (!book) throw bad("not an Excel workbook");
  const XLSX = sheetjs();
  // Only the workbook stream is handed over: the library never sees the container, macros or embedded objects.
  const wb = XLSX.read(book, { type: "buffer", dense: true, cellNF: true, cellFormula: false, cellHTML: false, cellStyles: false, cellDates: false, sheetRows: MAX_ROWS + 2 });
  const date1904 = !!(wb.Workbook?.WBProps as { date1904?: unknown } | undefined)?.date1904;
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = []; let chars = 0;
  wb.SheetNames.forEach((name, i) => {
    const data = (wb.Sheets[name] as any)?.["!data"] as any[][] | undefined; if (!data) return;
    const grid: string[][] = [];
    data.forEach((row) => {
      const cells: string[] = []; grid.push(cells);
      row?.forEach((c, col) => {
        if (col >= MAX_COLS || !c || c.v === undefined || c.t === "z") return;
        let val: string;
        if (c.t === "n") {
          const fmt = typeof c.z === "string" ? c.z : "";
          val = fmt && XLSX.SSF.is_date(fmt) && c.v > 0 ? excelDate(c.v, date1904) : fmt.replace(/"[^"]*"|\\./g, "").includes("%") ? `${Number((c.v * 100).toPrecision(12))}%` : String(Number(Number(c.v).toPrecision(12)));
        } else val = c.t === "b" ? (c.v ? "TRUE" : "FALSE") : c.t === "e" ? String(c.w ?? "#ERROR") : String(c.v);
        cells[col] = val; chars += val.length; checkChars(chars);
      });
    });
    const tb = gridToTable(name, grid.map((r) => Array.from(r, (x) => x ?? "")), i + 1, warnings); if (!tb) return;
    tables.push(tb); pages.push(sheetPage(i + 1, name, tb, !!wb.Workbook?.Sheets?.[i]?.Hidden));
  });
  return { pages: pages.length ? pages : [emptyPage()], tables, warnings };
}
