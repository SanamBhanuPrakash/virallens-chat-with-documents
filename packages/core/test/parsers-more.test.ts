// Every fixture is generated here. SheetJS (an independent implementation) writes the .xls workbook and the OLE containers.
import { describe, expect, it } from "vitest";
import { zipSync, strToU8, type Zippable } from "fflate";
import { createRequire } from "node:module";
import { createCanvas } from "@napi-rs/canvas";
import { ALLOWED_EXT, extractNonPdf, isAcceptableName, kindFromExt, mimeForKind, sniffKind, unsupportedMessage, type FileKind } from "../src/extract/office.js";
import { decodeImage } from "../src/extract/image.js";

const XLSX = createRequire(import.meta.url)("xlsx") as typeof import("xlsx");
const zip = (files: Record<string, string>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])) as Zippable));
/** Sniffs as the worker does, then extracts. */
function read(bytes: Buffer, name: string, kind: FileKind) {
  expect(sniffKind(bytes, name)).toBe(kind);
  const ex = extractNonPdf(kind as Exclude<FileKind, "pdf" | "image">, bytes, name);
  return { ...ex, text: ex.pages.map((p) => p.text).join("\n") };
}

describe("any text file, whatever its name", () => {
  it("accepts unknown and missing extensions when the bytes are text", () => {
    for (const name of ["Dockerfile", "Makefile", ".env.example", ".gitignore", "main.zig", "query.hcl", "notes.c++"]) {
      expect(isAcceptableName(name), name).toBe(true);
      expect(read(Buffer.from("FROM node:22\nRUN pnpm install\n"), name, "code").text).toContain("RUN pnpm install");
      expect(mimeForKind(kindFromExt(""), "")).toBe("text/plain");
    }
  });
  it("reads UTF-16 with a byte-order mark, both byte orders", () => {
    const le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Total: 42 €", "utf16le")]);
    const be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("Total: 42 €", "utf16le").swap16()]);
    for (const b of [le, be]) { expect(read(b, "export.unknownext", "code").text).toBe("Total: 42 €"); expect(read(b, "a.txt", "txt").text).toBe("Total: 42 €"); }
  });
  it("refuses binary content and known binary formats", () => {
    expect(sniffKind(Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0]), "tool")).toBeNull();
    expect(sniffKind(Buffer.from([0x41, 0x01, 0x02]), "data.blob")).toBeNull();
    expect(sniffKind(Buffer.from([0x63, 0x61, 0x66, 0xe9]), "mystery.zzz")).toBeNull();       // not UTF-8 and no known type
    expect(sniffKind(Buffer.from("%PDF-1.7 all ascii"), "statement")).toBeNull();             // a PDF without its extension is not indexed as source
    for (const name of ["a.exe", "a.zip", "a.mp4", "photo.heic", "scan.tiff", "sheet.numbers"]) { expect(isAcceptableName(name), name).toBe(false); expect(sniffKind(Buffer.from("text"), name)).toBeNull(); }
    expect(unsupportedMessage("photo.heic")).toContain("JPG or PNG");
    expect(unsupportedMessage("a.zip")).toContain("Archives");
  });
  it("jsonl and svg are text; long embedded data is dropped", () => {
    expect(read(Buffer.from('{"a":1}\n{"a":2}\n'), "log.jsonl", "code").text).toContain('{"a":2}');
    const svg = `<svg><text>Revenue 2024</text><image href="data:image/png;base64,${"A".repeat(5000)}"/></svg>`;
    const t = read(Buffer.from(svg), "chart.svg", "code").text;
    expect(t).toContain("Revenue 2024"); expect(t).toContain("embedded data omitted"); expect(t.length).toBeLessThan(200);
  });
});

const NS = 'xmlns:office="o" xmlns:text="t" xmlns:table="tb" xmlns:draw="d" xmlns:presentation="p" xmlns:style="s"';
const odf = (type: string, body: string, styles = "") => zip({ mimetype: `application/vnd.oasis.opendocument.${type}`, "content.xml": `<office:document-content ${NS}><office:automatic-styles>${styles}</office:automatic-styles><office:body>${body}</office:body></office:document-content>` });
const cell = (v: string, attrs = "") => `<table:table-cell ${attrs}><text:p>${v}</text:p></table:table-cell>`;
const row = (...c: string[]) => `<table:table-row>${c.join("")}</table:table-row>`;

describe("OpenDocument", () => {
  it("odt: headings, lists, tables; tracked deletions, comments and hidden text are excluded", () => {
    const b = odf("text", `<office:text>
      <text:tracked-changes><text:changed-region><text:deletion><text:p>OLD PRICE 999</text:p></text:deletion></text:changed-region></text:tracked-changes>
      <text:h text:outline-level="1">Agreement</text:h>
      <text:p>Notice is <text:span>30</text:span><text:s/>days.<office:annotation><text:p>reviewer remark</text:p></office:annotation><text:span text:style-name="H">SECRET</text:span></text:p>
      <text:list><text:list-item><text:p>Version 1.50</text:p></text:list-item></text:list>
      <table:table>${row(cell("Item"), cell("Fee"))}${row(cell("Hosting"), cell("4,500"))}</table:table></office:text>`,
      '<style:style style:name="H"><style:text-properties text:display="none"/></style:style>');
    const ex = read(b, "a.odt", "odt");
    expect(ex.text).toContain("# Agreement"); expect(ex.text).toContain("Notice is 30 days."); expect(ex.text).toContain("• Version 1.50");
    expect(ex.text).not.toMatch(/999|remark|SECRET/); expect(ex.warnings.join()).toMatch(/hidden/);
    expect(ex.tables[0]).toMatchObject({ header: ["Item", "Fee"], rows: [["Hosting", "4,500"]] });
  });
  it("ods: shown values, ISO dates, huge repeats stay bounded", () => {
    const b = odf("spreadsheet", `<office:spreadsheet><table:table table:name="Fees">
      ${row(cell("Name"), cell("Due"), cell("Rate"), '<table:table-cell table:number-columns-repeated="16000"/>')}
      ${row(cell("Acme"), cell("01/02/25", 'office:value-type="date" office:date-value="2025-02-01"'), cell("34.8%", 'office:value-type="percentage" office:value="0.348"'))}
      <table:table-row table:number-rows-repeated="1048000"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>
      <table:table-row table:number-rows-repeated="1000000000">${cell("x", 'table:number-columns-repeated="1000000000"')}</table:table-row>
    </table:table></office:spreadsheet>`);
    const ex = read(b, "a.ods", "ods");
    expect(ex.tables[0]!.rows[0]!.slice(0, 3)).toEqual(["Acme", "2025-02-01", "34.8%"]);
    expect(ex.tables[0]!.rows.length).toBe(5000); expect(ex.warnings.join()).toMatch(/truncated/);
  });
  it("odp: one slide per page with speaker notes", () => {
    const b = odf("presentation", '<office:presentation><draw:page><draw:frame><draw:text-box><text:p>Roadmap</text:p></draw:text-box></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>Mention supplier</text:p></draw:text-box></draw:frame></presentation:notes></draw:page><draw:page><draw:frame><draw:text-box><text:p>Risks</text:p></draw:text-box></draw:frame></draw:page></office:presentation>');
    const ex = read(b, "a.odp", "odp");
    expect(ex.pages.map((p) => p.text)).toEqual(["Slide 1\nRoadmap\nSpeaker notes: Mention supplier", "Slide 2\nRisks"]);
  });
  it("the declared OpenDocument type must match the extension", () => {
    expect(sniffKind(odf("text", "<office:text/>"), "a.ods")).toBeNull();
    expect(sniffKind(zip({ "content.xml": "<a/>" }), "a.odt")).toBeNull();
  });
});

describe("zip formats: entity and size protections", () => {
  const bomb = '<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]>';
  const huge = " ".repeat(41 * 1024 * 1024);
  const epubParts = (chapter: string) => ({ "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>', "OPS/book.opf": '<package><manifest><item id="c1" href="c1.xhtml"/></manifest><spine><itemref idref="c1"/></spine></package>', "OPS/c1.xhtml": chapter });
  const cases: [string, FileKind, (payload: string) => Buffer][] = [
    ["a.odt", "odt", (p) => zip({ mimetype: "application/vnd.oasis.opendocument.text", "content.xml": p })],
    ["a.ods", "ods", (p) => zip({ mimetype: "application/vnd.oasis.opendocument.spreadsheet", "content.xml": p })],
    ["a.odp", "odp", (p) => zip({ mimetype: "application/vnd.oasis.opendocument.presentation", "content.xml": p })],
    ["a.epub", "epub", (p) => zip(epubParts(p))],
    ["a.docx", "docx", (p) => zip({ "word/document.xml": p })],
    ["a.docm", "docx", (p) => zip({ "word/document.xml": p })],
  ];
  it.each(cases)("%s refuses entity declarations and decompression bombs", (name, kind, make) => {
    expect(() => read(make(`${bomb}<a>&b;</a>`), name, kind)).toThrow(/entity/i);
    expect(() => read(make(huge), name, kind)).toThrow(expect.objectContaining({ extractCode: "too_large" }));
  });
  it("Office text is taken literally: numbers are not rewritten, numeric references are decoded", () => {
    const run = (t: string) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`;
    const b = zip({ "word/document.xml": `<w:document><w:body>${["1.50", "007", "1e3", "It&#8217;s due"].map(run).join("")}</w:body></w:document>` });
    expect(read(b, "n.docx", "docx").text).toBe("1.50\n\n007\n\n1e3\n\nIt’s due");
  });
});

describe("RTF, EPUB, e-mail, notebooks", () => {
  it("rtf: text, unicode, code pages, tables; hidden, deleted and binary groups are excluded", () => {
    const rtf = String.raw`{\rtf1\ansi\ansicpg1252{\fonttbl{\f0 Arial;}}{\*\generator Secret;}{\pict\pngblip 89504e47}Caf\'e9 costs \u8364?5.\par Visible {\v HIDDEN}{\deleted GONE} end\par Item\cell Fee\cell\row\par}`;
    const ex = read(Buffer.from(rtf, "latin1"), "a.rtf", "rtf");
    expect(ex.text).toContain("Café costs €5."); expect(ex.text).toContain("Visible end"); expect(ex.text).toContain("Item | Fee");
    expect(ex.text).not.toMatch(/HIDDEN|GONE|Arial|Secret|8950/); expect(ex.warnings.join()).toMatch(/hidden/);
    expect(sniffKind(Buffer.from(rtf), "saved-by-word.doc")).toBe("rtf");
    expect(sniffKind(Buffer.from("plain"), "a.rtf")).toBeNull();
    expect(() => read(Buffer.from("{\\rtf1" + "{".repeat(5000)), "deep.rtf", "rtf")).toThrow(/nested/);
  });
  it("epub: chapters in spine order, scripts and head dropped", () => {
    const page = (t: string) => `<?xml version="1.0"?><!DOCTYPE html><html><head><title>meta title</title></head><body><h1>${t}</h1><script>alert(1)</script><p>Body of ${t}.</p></body></html>`;
    const b = zip({
      mimetype: "application/epub+zip", "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
      "OPS/book.opf": '<package><manifest><item id="b" href="text/two%20b.xhtml"/><item id="a" href="text/one.xhtml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>',
      "OPS/text/one.xhtml": page("First"), "OPS/text/two b.xhtml": page("Second"),
    });
    const ex = read(b, "book.epub", "epub");
    expect(ex.pages.map((p) => p.flags.chapter)).toEqual([1, 2]); expect(ex.text.indexOf("First")).toBeLessThan(ex.text.indexOf("Second"));
    expect(ex.text).not.toMatch(/alert|meta title/);
  });
  it("eml: headers, decoded body, attachment names only", () => {
    const eml = ["From: =?utf-8?B?SsO8cmdlbg==?= <j@example.com>", "To: a@example.com", "Subject: =?utf-8?Q?Invoice_=E2=82=AC40?=", "Date: Tue, 1 Jul 2025 10:00:00 +0000", "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="X"', "",
      "--X", 'Content-Type: multipart/alternative; boundary="Y"', "", "--Y", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable", "", "The total is =E2=82=AC40, due Fri=", "day.", "--Y", "Content-Type: text/html", "", "<p>HTML COPY</p><img src=http://example.invalid/track.png>", "--Y--",
      "--X", "Content-Type: application/pdf", 'Content-Disposition: attachment; filename="invoice.pdf"', "Content-Transfer-Encoding: base64", "", "JVBERi0xLjQ=", "--X--", ""].join("\r\n");
    const ex = read(Buffer.from(eml, "latin1"), "m.eml", "eml");
    expect(ex.text).toContain("Subject: Invoice €40"); expect(ex.text).toContain("From: Jürgen"); expect(ex.text).toContain("The total is €40, due Friday.");
    expect(ex.text).toContain("invoice.pdf"); expect(ex.text).not.toMatch(/HTML COPY|JVBER|%PDF/); expect(ex.warnings.join()).toMatch(/attachment/);
    expect(sniffKind(Buffer.from("just words"), "m.eml")).toBeNull();
  });
  it("ipynb: source and text outputs, no base64 payloads", () => {
    const nb = { cells: [{ cell_type: "markdown", source: ["# Analysis\n", "Loads data."] }, { cell_type: "code", source: "print(total)", outputs: [{ output_type: "stream", text: ["42\n"] }, { output_type: "display_data", data: { "image/png": "iVBOR".repeat(10000), "text/plain": "<Figure>" } }] }] };
    const ex = read(Buffer.from(JSON.stringify(nb)), "n.ipynb", "ipynb");
    expect(ex.text).toContain("Loads data."); expect(ex.text).toContain("Output of cell 2:\n42"); expect(ex.text).not.toContain("iVBOR");
    expect(() => read(Buffer.from("{oops"), "n.ipynb", "ipynb")).toThrow();
  });
});

// ───────── legacy Office ─────────
function ole(streams: Record<string, Buffer>): Buffer {
  const cfb = XLSX.CFB.utils.cfb_new();
  for (const [name, data] of Object.entries(streams)) XLSX.CFB.utils.cfb_add(cfb, `/${name}`, data);
  return Buffer.from(XLSX.CFB.write(cfb, { type: "buffer" }) as Buffer);
}
const u32 = (...v: number[]) => { const b = Buffer.alloc(v.length * 4); v.forEach((x, i) => b.writeUInt32LE(x >>> 0, i * 4)); return b; };

/** A minimal Word 97 file laid out per [MS-DOC]: one compressed and one UTF-16 piece, character and paragraph properties. */
function makeDoc(encrypted = false) {
  const first = 'Fees\rNotice is 30 days.\rSECRET\rItem\x07Fee\x07\x07Hosting\x074500\x07\x07';
  const second = 'Grüße €\r\x13 HYPERLINK "http://x" \x14our site\x15\r';
  const A = 0x400, B = 0x600, wd = Buffer.alloc(0x1000);
  wd.writeUInt16LE(0xa5ec, 0); wd.writeUInt16LE(0xc1, 2); wd.writeUInt16LE(0x0200 | (encrypted ? 0x0100 : 0), 0x0a); wd.writeUInt32LE(first.length + second.length, 0x4c);
  wd.write(first, A, "latin1"); wd.write(second, B, "utf16le");
  // character properties: "SECRET\r" is hidden text
  const hs = A + first.indexOf("SECRET"), chp = 0xc00;
  u32(A, hs, hs + 7, B + second.length * 2).copy(wd, chp); wd[chp + 16 + 1] = 200; Buffer.from([3, 0x3c, 0x08, 1]).copy(wd, chp + 400); wd[chp + 511] = 3;
  // paragraph properties: the first paragraph is Heading 1, the two row marks end table rows
  const r1 = A + first.indexOf("\x07\x07") + 1, r2 = A + first.length - 1, pap = 0xe00;
  u32(A, A + 5, r1, r1 + 1, r2, r2 + 1, B + second.length * 2).copy(wd, pap);
  [180, 190, 200, 190, 200, 190].forEach((o, i) => { wd[pap + 28 + i * 13] = o; });
  Buffer.from([0, 1, 1, 0]).copy(wd, pap + 360); Buffer.from([0, 1, 0, 0]).copy(wd, pap + 380); Buffer.from([3, 0, 0, 0x17, 0x24, 1]).copy(wd, pap + 400); wd[pap + 511] = 6;
  const pcd = (fc: number) => { const b = Buffer.alloc(8); b.writeUInt32LE(fc >>> 0, 2); return b; };
  const plc = Buffer.concat([u32(0, first.length, first.length + second.length), pcd((A * 2) | 0x40000000), pcd(B)]);
  const clx = Buffer.concat([Buffer.from([2]), u32(plc.length), plc]);
  const bte = (pn: number) => u32(A, B + second.length * 2, pn);
  const table = Buffer.concat([clx, bte(chp / 512), bte(pap / 512)]);
  wd.writeUInt32LE(0, 0x1a2); wd.writeUInt32LE(clx.length, 0x1a6);
  wd.writeUInt32LE(clx.length, 0xfa); wd.writeUInt32LE(12, 0xfe); wd.writeUInt32LE(clx.length + 12, 0x102); wd.writeUInt32LE(12, 0x106);
  return ole({ WordDocument: wd, "1Table": table });
}

describe("legacy binary Office", () => {
  it(".doc: text in order, headings, a real table, fields resolved, hidden text excluded", () => {
    const ex = read(makeDoc(), "old.doc", "doc");
    expect(ex.text).toContain("# Fees"); expect(ex.text).toContain("Notice is 30 days."); expect(ex.text).toContain("Grüße €"); expect(ex.text).toContain("our site");
    expect(ex.text).not.toMatch(/SECRET|HYPERLINK/); expect(ex.warnings.join()).toMatch(/hidden/);
    expect(ex.tables[0]).toMatchObject({ header: ["Item", "Fee"], rows: [["Hosting", "4500"]] });
  });
  it(".doc: password-protected, mislabelled and broken containers are refused", () => {
    expect(() => read(makeDoc(true), "e.doc", "doc")).toThrow(/password/);
    expect(sniffKind(makeDoc(), "x.xls")).toBeNull(); expect(sniffKind(makeDoc(), "x.ppt")).toBeNull();
    const cyc = makeDoc(); const fatAt = (cyc.readUInt32LE(76) + 1) * 512, dirStart = cyc.readUInt32LE(48);
    cyc.writeUInt32LE(dirStart, fatAt + dirStart * 4);   // the directory chain points back at itself
    expect(sniffKind(cyc, "loop.doc")).toBeNull(); expect(() => extractNonPdf("doc", cyc, "loop.doc")).toThrow(/cyclic/);
    const junk = makeDoc(); junk.fill(0xff, 512); expect(sniffKind(junk, "junk.doc")).toBeNull();
    expect(sniffKind(makeDoc().subarray(0, 700), "cut.doc")).toBeNull();
  });
  it(".xls: formatted values, ISO dates, percentages, hidden sheet", () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([["Name", "Due", "Rate", "Amount"], ["Acme", 45658, 0.348, 29800.5]]);
    ws.B2!.z = "m/d/yy"; ws.C2!.z = "0.0%";
    XLSX.utils.book_append_sheet(wb, ws, "Fees"); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([["k"], ["v"]]), "Old");
    wb.Workbook = { Sheets: [{ Hidden: 0 }, { Hidden: 1 }] };
    const b = Buffer.from(XLSX.write(wb, { type: "buffer", bookType: "biff8" }) as Buffer);
    const ex = read(b, "a.xls", "xls");
    expect(ex.tables[0]).toMatchObject({ caption: "Fees", header: ["Name", "Due", "Rate", "Amount"], rows: [["Acme", "2025-01-01", "34.8%", "29800.5"]] });
    expect(ex.pages[1]!.flags.hidden_sheet).toBe(true);
  });
  it(".ppt: current slides only (deleted text from earlier saves is ignored), outline, text boxes and notes", () => {
    const rec = (type: number, data: Buffer, instance = 0, container = false) => { const h = Buffer.alloc(8); h.writeUInt16LE((instance << 4) | (container ? 0xf : 0), 0); h.writeUInt16LE(type, 2); h.writeUInt32LE(data.length, 4); return Buffer.concat([h, data]); };
    const box = (type: number, kidsOf: Buffer[], instance = 0) => rec(type, Buffer.concat(kidsOf), instance, true);
    const chars = (t: string) => rec(0x0fa0, Buffer.from(t, "utf16le"));
    const persistAtom = (ref: number, id: number) => rec(0x03f3, u32(ref, 0, 0, id, 0));
    const document = box(0x03e8, [box(0x0ff0, [persistAtom(2, 256), chars("Outline title")], 0), box(0x0ff0, [persistAtom(9, 1), chars("MASTER PLACEHOLDER")], 1), box(0x0ff0, [persistAtom(3, 512)], 2)]);
    const slide = (t: string) => box(0x03ee, [box(0xf00d, [chars(t)])]);
    const notes = box(0x03f0, [rec(0x03f1, u32(256, 0)), box(0xf00d, [rec(0x0fa8, Buffer.from("Say hello", "latin1"))])]);
    const parts = [document, slide("DELETED SLIDE TEXT"), notes, slide("Text box body")];
    const at: number[] = []; let n = 0; for (const p of parts) { at.push(n); n += p.length; }
    const dir1 = rec(0x1772, u32((3 << 20) | 1, at[0]!, at[1]!, at[2]!)), edit1At = n + dir1.length;
    const edit1 = rec(0x0ff5, u32(0, 0, 0, n, 1, 4, 0));
    const dir2At = edit1At + edit1.length, dir2 = rec(0x1772, u32((1 << 20) | 2, at[3]!)), edit2At = dir2At + dir2.length;
    const edit2 = rec(0x0ff5, u32(0, 0, edit1At, dir2At, 1, 4, 0));
    const user = Buffer.concat([rec(0x0ff6, u32(0x14, 0xe391c05f, edit2At, 0, 0))]);
    const ex = read(ole({ "PowerPoint Document": Buffer.concat([...parts, dir1, edit1, dir2, edit2]), "Current User": user }), "a.ppt", "ppt");
    expect(ex.pages.map((p) => p.text)).toEqual(["Slide 1\nOutline title\nText box body\nSpeaker notes: Say hello"]);
  });
});

describe("images", () => {
  const canvas = () => { const c = createCanvas(64, 32); const g = c.getContext("2d"); g.fillStyle = "#f00"; g.fillRect(0, 0, 64, 32); return c; };
  const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
  it("AVIF is recognised and really decoded; an oversized one is refused before decoding", async () => {
    const avif = await canvas().encode("avif");
    expect(ALLOWED_EXT.has("avif")).toBe(true); expect(sniffKind(avif, "a.avif")).toBe("image");
    expect(size((await decodeImage(avif)).png)).toEqual([64, 32]);
    const big = Buffer.from(avif); const at = big.indexOf("ispe"); big.writeUInt32BE(100_000, at + 8); big.writeUInt32BE(100_000, at + 12);
    expect(sniffKind(big, "a.avif")).toBeNull();
    await expect(decodeImage(big)).rejects.toMatchObject({ extractCode: "too_large" });
  });
  it("a damaged or unsupported image is an error, never a crash of this process", async () => {
    const png = canvas().toBuffer("image/png");
    expect(size((await decodeImage(png)).thumb)).toEqual([64, 32]);
    for (const bad of [png.subarray(0, 33), Buffer.concat([png.subarray(0, 8), Buffer.alloc(40, 7)]), Buffer.from("II*\0\x08\0\0\0", "latin1"), Buffer.from([0xff, 0xd8, 0xff, 7, 7, 7, 7, 7])]) {
      await expect(decodeImage(bad)).rejects.toMatchObject({ extractCode: "corrupt" });
    }
  });
});
