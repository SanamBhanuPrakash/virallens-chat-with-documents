// RTF, EPUB, e-mail (.eml) and Jupyter notebooks. Every one is a single linear pass; nothing is executed or fetched.
import { attr, checkChars, deep, emptyPage, htmlToParas, linesPage, pageify, parseXml, unzipText, MAX_ZIP_PARTS, type Extracted, type NonPdfPage } from "./common.js";

const decoder = (label: string) => { try { return new TextDecoder(label); } catch { return new TextDecoder("windows-1252"); } };

// ───────── RTF ─────────
const RTF_SKIP = new Set("fonttbl filetbl colortbl stylesheet listtable listoverridetable revtbl rsidtbl info generator pict object objdata themedata colorschememapping datastore latentstyles xmlnstbl fldinst bkmkstart bkmkend header headerl headerr headerf footer footerl footerr footerf annotation atnid atnauthor mmathPr nonshppict sp".split(" "));
const RTF_CHARS: Record<string, string> = { par: "\n\n", sect: "\n\n", page: "\n\n", line: "\n", row: "\n", cell: " | ", nestcell: " | ", nestrow: "\n", tab: "\t", emdash: "—", endash: "–", bullet: "•", lquote: "‘", rquote: "’", ldblquote: "“", rdblquote: "”", emspace: " ", enspace: " " };
const RTF_CODEPAGE: Record<number, string> = { 874: "windows-874", 932: "shift_jis", 936: "gbk", 949: "euc-kr", 950: "big5" };

export function extractRtf(src: string): Extracted {
  type S = { skip: boolean; hidden: boolean; uc: number };
  let st: S = { skip: false, hidden: false, uc: 1 }; const stack: S[] = [];
  let out = "", bytes: number[] = [], fallback = 0, hiddenRuns = 0, wasHidden = false;
  let cp = decoder("windows-1252");
  const flush = () => { if (bytes.length) { const s = cp.decode(new Uint8Array(bytes)); bytes = []; out += s; } };
  const visible = () => {
    if (st.skip) return false;
    if (st.hidden) { if (!wasHidden) hiddenRuns++; wasHidden = true; return false; }
    wasHidden = false; return true;
  };
  const emit = (s: string) => { flush(); if (visible()) { out += s; checkChars(out.length); } };
  const word = /([a-zA-Z]{1,32})(-?\d{1,10})?[ ]?/y;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (ch === "{") { flush(); fallback = 0; if (stack.length >= 1000) throw new Error("RTF is nested too deeply"); stack.push({ ...st }); }
    else if (ch === "}") { flush(); fallback = 0; st = stack.pop() ?? st; }
    else if (ch === "\\") {
      word.lastIndex = i + 1; const m = word.exec(src);
      if (m) {
        i = word.lastIndex - 1;
        const w = m[1]!, n = m[2] === undefined ? undefined : Number(m[2]);
        if (w === "bin") { i += Math.max(0, n ?? 0); continue; }
        if (fallback > 0) { fallback--; continue; }
        if (RTF_SKIP.has(w)) st.skip = true;
        else if (w === "shptxt") st.skip = false;               // text boxes live inside an otherwise ignorable group
        else if (w === "v" || w === "deleted") st.hidden = n !== 0;
        else if (w === "plain") st.hidden = false;
        else if (w === "uc") st.uc = Math.max(0, Math.min(8, n ?? 1));
        else if (w === "u" && n !== undefined) { emit(String.fromCharCode(n < 0 ? n + 65536 : n)); fallback = st.uc; }
        else if (w === "ansicpg" && n !== undefined) cp = decoder(RTF_CODEPAGE[n] ?? `windows-${n}`);
        else if (RTF_CHARS[w]) emit(RTF_CHARS[w]!);
      } else {
        const c = src[++i];
        if (c === "'") { const hex = src.slice(i + 1, i + 3); i += 2; if (fallback > 0) { fallback--; continue; } const v = parseInt(hex, 16); if (!Number.isNaN(v) && visible()) { bytes.push(v); if (bytes.length > 4096) checkChars(out.length + bytes.length); } }
        else if (fallback > 0) fallback--;
        else if (c === "*") st.skip = true;
        else if (c === "\\" || c === "{" || c === "}") emit(c);
        else if (c === "~") emit(" ");
        else if (c === "_") emit("-");
        else if (c === "\n" || c === "\r") emit("\n\n");
      }
    } else if (ch !== "\r" && ch !== "\n") { if (fallback > 0) fallback--; else emit(ch); }
  }
  flush(); checkChars(out.length);
  const pages = pageify(out.split(/\n{2,}/).map((p) => p.replace(/[ \t]+/g, " ").trim()).filter(Boolean));
  if (!pages.length) pages.push(emptyPage());
  const warnings: string[] = [];
  if (hiddenRuns) { warnings.push(`${hiddenRuns} hidden text run(s) were excluded`); pages[0]!.flags.hidden_text_excluded_runs = hiddenRuns; }
  return { pages, tables: [], warnings };
}

// ───────── EPUB ─────────
const resolvePath = (base: string, href: string) => {
  let rel = href.split("#")[0]!; try { rel = decodeURIComponent(rel); } catch { /* keep as written */ }
  const out: string[] = [];
  for (const part of `${base}${rel}`.split("/")) { if (part === "..") out.pop(); else if (part && part !== ".") out.push(part); }
  return out.join("/");
};
export function extractEpub(b: Buffer): Extracted {
  const meta = unzipText(b, (n) => n === "META-INF/container.xml" || n === "META-INF/encryption.xml");
  const opfPath = attr(deep(parseXml(meta["META-INF/container.xml"]!), "rootfile")[0], "full-path"); if (!opfPath) throw new Error("no package document");
  const opf = parseXml(unzipText(b, (n) => n === opfPath)[opfPath]!);
  const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = new Map(deep(opf, "item").map((i) => [attr(i, "id"), attr(i, "href")]));
  const spine = deep(opf, "itemref").map((r) => items.get(attr(r, "idref"))).filter((h): h is string => !!h).map((h) => resolvePath(base, h));
  if (spine.length > MAX_ZIP_PARTS) throw Object.assign(new Error("This book has too many sections."), { extractCode: "too_large" });
  const wanted = new Set(spine);
  // font obfuscation is normal; encrypted chapters mean the book is DRM-protected
  const locked = meta["META-INF/encryption.xml"] ? parseXml(meta["META-INF/encryption.xml"]) : [];
  if ([...deep(locked, "CipherReference"), ...deep(locked, "enc:CipherReference")].some((c) => wanted.has(resolvePath("", attr(c, "URI") ?? "")))) throw new Error("This book is DRM-protected");
  const files = unzipText(b, (n) => wanted.has(n));
  const pages: NonPdfPage[] = []; let chars = 0, hidden = 0, chapter = 0;
  for (const path of spine) {
    const html = files[path]; if (html === undefined) continue;
    const r = htmlToParas(html, true); hidden += r.hidden; chapter++;
    for (const p of pageify(r.paras)) { chars += p.text.length; checkChars(chars); pages.push({ ...p, pageNo: pages.length + 1, flags: { chapter } }); }
  }
  if (!pages.length) pages.push(emptyPage());
  if (hidden) pages[0]!.flags.hidden_html_elements = hidden;
  return { pages, tables: [], warnings: hidden ? [`${hidden} element(s) styled as hidden are present in the book (kept as untrusted text)`] : [] };
}

// ───────── E-mail ─────────
const MAX_MIME_PARTS = 200, MAX_MIME_DEPTH = 8;
type Mail = { paras: string[]; attachments: string[]; hidden: number; parts: number; chars: number };
const bytesOf = (latin: string) => Buffer.from(latin, "latin1");
const charsetText = (b: Buffer, charset?: string) => {
  if (charset) return decoder(charset.toLowerCase()).decode(b);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("windows-1252").decode(b); }
};
const unQuoted = (s: string) => s.replace(/=\r?\n/g, "").replace(/=([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
const headerText = (v: string) => charsetText(bytesOf(v))
  .replace(/(\?=)\s+(?==\?)/g, "$1")
  .replace(/=\?([^?\s]{1,40})\?([bBqQ])\?([^?]{0,2000})\?=/g, (_m, cs: string, enc: string, data: string) => charsetText(enc.toLowerCase() === "b" ? Buffer.from(data, "base64") : bytesOf(unQuoted(data.replace(/_/g, " "))), cs.split("*")[0]));
function splitHeaders(src: string): { headers: Map<string, string>; body: string } {
  const m = /\r?\n\r?\n/.exec(src);
  const head = /^\r?\n/.test(src) ? "" : m ? src.slice(0, m.index) : src;
  const body = head === "" ? src.replace(/^\r?\n/, "") : m ? src.slice(m.index + m[0].length) : "";
  const headers = new Map<string, string>();
  for (const line of head.slice(0, 200_000).replace(/\r?\n(?=[ \t])/g, "").split(/\r?\n/)) {
    const c = line.indexOf(":"); if (c < 1) continue;
    const k = line.slice(0, c).trim().toLowerCase(); if (!headers.has(k)) headers.set(k, line.slice(c + 1).trim());
  }
  return { headers, body };
}
const param = (value: string | undefined, name: string) => { const m = new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, "i").exec(value ?? ""); return m ? m[1] ?? m[2] : undefined; };
const typeOf = (h: Map<string, string>) => (h.get("content-type") ?? "text/plain").split(";")[0]!.trim().toLowerCase();
function subParts(body: string, boundary: string): string[] {
  const mark = `--${boundary}`, hay = `\n${body}`, out: string[] = [];
  let at = hay.indexOf(`\n${mark}`);
  while (at >= 0 && out.length < MAX_MIME_PARTS) {
    if (hay.startsWith("--", at + 1 + mark.length)) break;
    const start = hay.indexOf("\n", at + 1); if (start < 0) break;
    const next = hay.indexOf(`\n${mark}`, start);
    out.push(hay.slice(start + 1, next < 0 ? hay.length : next).replace(/\r$/, ""));
    at = next;
  }
  return out;
}
function mailHeaders(h: Map<string, string>, mail: Mail) {
  const lines = ["subject", "from", "to", "cc", "date"].filter((k) => h.get(k)).map((k) => `${k[0]!.toUpperCase()}${k.slice(1)}: ${headerText(h.get(k)!).slice(0, 2000)}`);
  if (lines.length) mail.paras.push(lines.join("\n"));
}
function mimePart(src: string, depth: number, mail: Mail) {
  if (depth > MAX_MIME_DEPTH || ++mail.parts > MAX_MIME_PARTS) return;
  const { headers, body } = splitHeaders(src);
  const type = typeOf(headers), disposition = headers.get("content-disposition"), ct = headers.get("content-type");
  const name = param(disposition, "filename") ?? param(ct, "name");
  if (type.startsWith("multipart/")) {
    let parts = subParts(body, param(ct, "boundary") ?? "\0");
    if (type === "multipart/alternative") {   // the same content twice: take plain text, else whatever carries the HTML
      const types = parts.map((p) => typeOf(splitHeaders(p).headers));
      const pick = types.indexOf("text/plain") >= 0 ? types.indexOf("text/plain") : types.findIndex((t) => t === "text/html" || t.startsWith("multipart/"));
      parts = parts.slice(pick < 0 ? 0 : pick, pick < 0 ? 1 : pick + 1);
    }
    for (const p of parts) mimePart(p, depth + 1, mail);
    return;
  }
  if (type === "message/rfc822") { mailHeaders(splitHeaders(body).headers, mail); mimePart(body, depth + 1, mail); return; }
  if (/^\s*attachment/i.test(disposition ?? "") || (type !== "text/plain" && type !== "text/html")) { mail.attachments.push(headerText(name ?? type).slice(0, 200)); return; }
  const enc = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const raw = enc === "base64" ? Buffer.from(body, "base64") : bytesOf(enc === "quoted-printable" ? unQuoted(body) : body);
  const text = charsetText(raw, param(ct, "charset"));
  mail.chars += text.length; checkChars(mail.chars);
  if (type === "text/html") { const r = htmlToParas(text, true); mail.hidden += r.hidden; mail.paras.push(...r.paras); }
  else mail.paras.push(...text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter(Boolean));
}
export function extractEml(b: Buffer): Extracted {
  const src = b.toString("latin1").replace(/^\xef\xbb\xbf/, "");
  const mail: Mail = { paras: [], attachments: [], hidden: 0, parts: 0, chars: 0 };
  mailHeaders(splitHeaders(src).headers, mail);
  mimePart(src, 0, mail);
  const warnings: string[] = [];
  if (mail.attachments.length) {
    mail.paras.push(`Attachments (names only, contents not read): ${mail.attachments.join(", ")}`);
    warnings.push(`${mail.attachments.length} attachment(s) were not read; upload them separately to search them`);
  }
  const pages = pageify(mail.paras); if (!pages.length) pages.push(emptyPage());
  if (mail.hidden) { pages[0]!.flags.hidden_html_elements = mail.hidden; warnings.push(`${mail.hidden} element(s) styled as hidden are present in the message (kept as untrusted text)`); }
  return { pages, tables: [], warnings };
}

// ───────── Jupyter notebooks ─────────
const MAX_CELLS = 5000, MAX_OUTPUT_CHARS = 4000;
const joined = (v: unknown): string => (Array.isArray(v) ? v.filter((x) => typeof x === "string").join("") : typeof v === "string" ? v : "");
export function extractIpynb(text: string): Extracted {
  const nb = JSON.parse(text) as any;
  const cells: any[] = Array.isArray(nb?.cells) ? nb.cells : Array.isArray(nb?.worksheets) ? nb.worksheets.flatMap((w: any) => (Array.isArray(w?.cells) ? w.cells : [])) : (() => { throw new Error("not a notebook"); })();
  if (cells.length > MAX_CELLS) throw Object.assign(new Error("This notebook has too many cells."), { extractCode: "too_large" });
  const pages: NonPdfPage[] = []; let buf: string[] = [], size = 0, total = 0, first = 1, cut = 0;
  const push = (last: number) => { if (buf.length) pages.push(linesPage(pages.length + 1, buf.join("\n\n"), { first_cell: first, last_cell: last })); buf = []; size = 0; };
  cells.forEach((c, i) => {
    const parts: string[] = [];
    const source = joined(c?.source ?? c?.input).trimEnd();
    if (source.trim()) parts.push(`Cell ${i + 1} (${String(c?.cell_type ?? "code").slice(0, 20)}):\n${source}`);
    for (const o of Array.isArray(c?.outputs) ? c.outputs : []) {
      // Only text results: images, HTML widgets and other binary payloads are never indexed.
      let t = joined(o?.text) || joined(o?.data?.["text/plain"]) || (o?.ename ? `${o.ename}: ${o.evalue ?? ""}` : "");
      t = t.replace(/\u001b\[[0-9;]*m/g, "").trimEnd(); if (!t.trim()) continue;
      if (t.length > MAX_OUTPUT_CHARS) { t = t.slice(0, MAX_OUTPUT_CHARS); cut++; }
      parts.push(`Output of cell ${i + 1}:\n${t}`);
    }
    if (!parts.length) return;
    const block = parts.join("\n"); total += block.length; checkChars(total);
    if (size + block.length > 2500) push(i);
    if (!buf.length) first = i + 1;
    buf.push(block); size += block.length;
  });
  push(cells.length);
  return { pages: pages.length ? pages : [emptyPage()], tables: [], warnings: cut ? [`${cut} long notebook output(s) were shortened`] : [] };
}

