/** Regressions from the security/grounding review: each of these reproduced before its fix. Pure functions, no database. */
import { describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { analyzeAnswer, splitSentences, NOTHING_FOUND } from "../src/rag/verify.js";
import { resolveCalcs } from "../src/rag/calc.js";
import { parseJudgement } from "../src/rag/judge.js";
import { chunkDocument, CHUNK_MAX } from "../src/extract/chunk.js";
import { extractCsv, extractHtml, extractNonPdf, parseCsv, sniffKind } from "../src/extract/office.js";
import { extractPage, mergeContinuations, openPdf, type PageTable } from "../src/extract/pdf.js";
import { imageSize, MAX_IMAGE_PIXELS, runJob, runWorkerLoop } from "../src/ingest.js";
import { encryptionEnabled } from "../src/crypto.js";

const db = vi.hoisted(() => ({ query: undefined as undefined | ((sql: string, args?: unknown[]) => Promise<{ rows: any[] }>) }));
vi.mock("../src/db/index.js", async (orig) => {
  const m = await orig<typeof import("../src/db/index.js")>();
  return { ...m, getPool: () => (db.query ? { query: db.query } : m.getPool()), withTenantTx: (ws: string, fn: any) => (db.query ? Promise.reject(Object.assign(new Error("storage down"), { code: "ECONNREFUSED" })) : m.withTenantTx(ws, fn)) };
});

const ev = [
  { eid: "E1", content: "Table: Revenue (pages 1–2)\nColumns: Region | Q1 | Q2\nRow 1: Region=EMEA; Q1=10.9; Q2=11.6\nRow 2: Region=APAC; Q1=-5.0; Q2=10\nRow 3: Region=LatAm; Q1=(4.0); Q2=9" },
  { eid: "E2", content: "The notice period is 30 days." }, { eid: "E3", content: "The cure period is 15 days." },
];
const run = (s: string) => { const c = resolveCalcs(`<<STATUS:supported>>\n${s}`, ev); return { c, a: analyzeAnswer(c.raw, ev, undefined, c.derived) }; };
const ok = (s: string) => { const r = run(s); if (!r.a.ok) throw new Error(r.a.reason); return r.a; };

describe("citations stay with the sentence they were written for", () => {
  it("tags placed after the full stop do not shift onto the next sentence", () => {
    const a = ok("The notice period is 30 days. [E2] The cure period is 15 days. [E3]");
    expect(a.text).toBe("The notice period is 30 days. [E2]\nThe cure period is 15 days. [E3]");
    expect(a.dropped).toEqual([]);
  });
  it("an abbreviation does not cut a sentence in half", () => {
    expect(splitSentences("The fee is approx. USD 5 per No. 7 unit. [E1]")).toHaveLength(1);
  });
});

describe("unverified text does not reach the user", () => {
  it("an abstention cannot smuggle in figures, links or claims", () => {
    for (const bad of ["The notice period is 90 days.", "The documents do not say; see http://evil.example for the text.", "Payment is not refundable."]) {
      const a = analyzeAnswer(`<<STATUS:insufficient>>\n${bad}`, ev);
      expect(a.ok && a.text).toBe(NOTHING_FOUND);
    }
    const honest = analyzeAnswer("<<STATUS:insufficient>>\nThe documents do not mention the 2025 pricing.", ev, undefined, [], "What is the 2025 price?");
    expect(honest.ok && honest.text).toBe("The documents do not mention the 2025 pricing.");
  });
  it("a trailing colon or a short sentence is not a free pass", () => {
    const a = ok("The notice period is 30 days. [E2]\nThe penalty for leaving is 90 thousand dollars, as follows:\nTermination is prohibited.\nIn short:");
    expect(a.text).toBe("The notice period is 30 days. [E2]\nIn short:");
    expect(a.outcome).toBe("partial");
  });
  it("our own row labels and page numbers do not support a figure", () => {
    expect(run("The notice period is 3 days. [E1]").a.ok).toBe(false);
  });
  it("a calculated value vouches only for the sentence that shows the working", () => {
    const a = ok("EMEA total is {{sum: 10.9 | 11.6}} overall. [E1]\nThe termination fee is USD 22.5 flat. [E2]");
    expect(a.text).not.toContain("termination fee");
  });
  it("an operand carrying a label is refused instead of computing with the digit in the label", () => {
    expect(run("Total is {{sum: Q1 10.9 | Q2 11.6}} overall. [E1]").c.rejected).toBe(1);
  });
  it("negative values keep their sign, and a dropped minus is refused", () => {
    expect(run("Net is {{sum: -5.0 | 10}} overall. [E1]").c.raw).toContain("5 (-5.0 + 10)");
    expect(run("Net is {{sum: (4.0) | 9}} overall. [E1]").c.raw).toContain("5 ((4.0) + 9)");
    expect(run("Net is {{sum: 5.0 | 10}} overall. [E1]").c.rejected).toBe(1);
  });
  it("reports the sentence removed for an unverifiable calculation", () => {
    expect(run("The notice period is 30 days. [E2]\nThe total is {{sum: 999 | 1}} dollars. [E2]").c.removed).toEqual(["The total is … dollars."]);
  });
  it("the judge fails closed on anything but an explicit yes", () => {
    expect(parseJudgement('{"supported":["no",0],"answers":"unsure"}', 2)).toEqual({ checked: true, supported: [false, false], answers: "partly" });
  });
});

const zip = (files: Record<string, string | Uint8Array>) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v]))));
const book = (sheet: string, styles = "") => zip({ "xl/workbook.xml": `<workbook><sheets><sheet name="S" sheetId="1" r:id="r1"/></sheets></workbook>`, "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>`, "xl/worksheets/sheet1.xml": sheet, ...(styles ? { "xl/styles.xml": styles } : {}) });

describe("one hostile or large upload cannot exhaust the worker", () => {
  it("type sniffing does not decompress a zip bomb", () => {
    const bomb = zip({ "word/document.xml": new Uint8Array(200 * 1024 * 1024) });
    const before = process.resourceUsage().maxRSS;
    expect(sniffKind(bomb, "a.docx")).toBe("docx");
    expect(process.resourceUsage().maxRSS - before).toBeLessThan(100 * 1024);   // KB
    expect(() => extractNonPdf("docx", bomb, "a.docx")).toThrow(/too large/);
  });
  it("refuses XML with millions of elements", () => {
    expect(() => extractNonPdf("docx", zip({ "word/document.xml": `<w:document><w:body>${"<w:p/>".repeat(2_100_000)}</w:body></w:document>` }), "a.docx")).toThrow(/too many elements/);
  });
  it("a cell claiming row 300,000,000 costs nothing, and 200k rows truncate instead of overflowing the stack", () => {
    const t = Date.now();
    expect(extractNonPdf("xlsx", book(`<worksheet><sheetData><row r="1"><c r="A1"><v>1</v></c></row><row r="300000000"><c r="A300000000"><v>2</v></c></row></sheetData></worksheet>`), "a.xlsx").tables[0]!.rows).toEqual([["2"]]);
    expect(Date.now() - t).toBeLessThan(2000);
    const big = extractNonPdf("xlsx", book(`<worksheet><sheetData>${Array.from({ length: 140_000 }, (_, i) => `<row><c r="A1"><v>${i}</v></c></row>`).join("")}</sheetData></worksheet>`), "a.xlsx");
    expect(big.tables[0]!.rows).toHaveLength(5000); expect(big.warnings[0]).toContain("truncated");
  });
  it("malformed HTML is processed in linear time, and a bad character reference is not fatal", () => {
    const t = Date.now();
    for (const s of ["<a ", "<script ", "<!-- ", "<h1>"]) extractHtml(s.repeat(60_000));
    expect(Date.now() - t).toBeLessThan(3000);
    expect(extractHtml("<p>ok &#99999999; fine</p>").pages[0]!.text).toBe("ok fine");
  });
  it("a single huge line or table cell is split into bounded chunks", () => {
    const text = chunkDocument([{ pageNo: 1, mode: "digital", text: "word ".repeat(20_000), lines: [] }], []);
    expect(Math.max(...text.map((c) => c.content.length))).toBeLessThanOrEqual(CHUNK_MAX + 200);
    const table = chunkDocument([], [{ page_start: 1, page_end: 1, header: ["a", "b"], rows: Array.from({ length: 12 }, () => ["y ".repeat(2500), "z"]), bbox: null }]);
    expect(Math.max(...table.map((c) => c.content.length))).toBeLessThanOrEqual(4200);
  });
  it("a page with an absurd number of text runs is reported unreadable instead of stalling layout analysis", async () => {
    const fake = { getPage: async () => ({ getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }), getTextContent: async () => ({ items: Array.from({ length: 40_000 }, (_, i) => ({ str: "x", transform: [3, 0, 0, 3, 5, i / 100], width: 2, height: 3 })) }), getOperatorList: async () => ({ fnArray: [], argsArray: [] }), cleanup() {} }) };
    expect(await extractPage(fake as any, 1)).toMatchObject({ mode: "unreadable", errorCode: "page_too_complex" });
  });
  it("reads image dimensions before decoding", () => {
    const png = Buffer.alloc(33); png.writeUInt32BE(0x89504e47, 0); png.write("IHDR", 12, "latin1"); png.writeUInt32BE(30_000, 16); png.writeUInt32BE(30_000, 20);
    const d = imageSize(png)!; expect(d.width * d.height).toBeGreaterThan(MAX_IMAGE_PIXELS);
    expect(imageSize(Buffer.from("474946383961" + "4001f000" + "0".repeat(20), "hex"))).toEqual({ width: 320, height: 240 });
  });
});

describe("content is neither lost nor mislabelled", () => {
  it("DOCX content controls are read", () => {
    const xml = `<w:document><w:body><w:sdt><w:sdtContent><w:p><w:r><w:t>Fee is USD 900.</w:t></w:r></w:p></w:sdtContent></w:sdt><w:p><w:r><w:t>Notice is </w:t></w:r><w:sdt><w:sdtContent><w:r><w:t>45 days.</w:t></w:r></w:sdtContent></w:sdt></w:p></w:body></w:document>`;
    expect(extractNonPdf("docx", zip({ "word/document.xml": xml }), "a.docx").pages[0]!.text).toBe("Fee is USD 900.\n\nNotice is 45 days.");
  });
  it("PPTX speaker notes follow the slide's relationship, not the file number", () => {
    const s = (t: string) => `<p:sld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:sld>`;
    const ex = extractNonPdf("pptx", zip({ "ppt/slides/slide1.xml": s("Alpha"), "ppt/slides/slide2.xml": s("Beta"), "ppt/slides/_rels/slide2.xml.rels": `<Relationships><Relationship Id="r2" Target="../notesSlides/notesSlide1.xml"/></Relationships>`, "ppt/notesSlides/notesSlide1.xml": s("about beta") }), "a.pptx");
    expect(ex.pages[0]!.text).not.toContain("about beta"); expect(ex.pages[1]!.text).toContain("Speaker notes: about beta");
  });
  it("XLSX dates and percentages read as the spreadsheet shows them", () => {
    const sheet = `<worksheet><sheetData><row><c r="A1" t="inlineStr"><is><t>Due</t></is></c><c r="B1" t="inlineStr"><is><t>Growth</t></is></c></row><row><c r="A2" s="1"><v>45658</v></c><c r="B2" s="2"><v>0.348</v></c></row></sheetData></worksheet>`;
    expect(extractNonPdf("xlsx", book(sheet, `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="10"/></cellXfs></styleSheet>`), "a.xlsx").tables[0]!.rows).toEqual([["2025-01-01", "34.8%"]]);
  });
  it("a quote inside a CSV field does not swallow the rest of the file", () => {
    expect(parseCsv('item,size\npipe,5" wide\nbolt,3\n')).toEqual([["item", "size"], ["pipe", '5" wide'], ["bolt", "3"]]);
    expect(extractCsv('a,b\n"x,y",2\n', "n").tables[0]!.rows).toEqual([["x,y", "2"]]);
  });
  it("two unrelated tables on consecutive pages stay separate; a real continuation still joins", () => {
    const t = (header: string[], y: number, h = 60): PageTable => ({ header, rows: [["a", "1"]], bbox: { x: 0, y, w: 100, h }, confidence: 1 });
    const join = (a: PageTable, b: PageTable) => mergeContinuations([{ pageNo: 1, height: 800, tables: [a] }, { pageNo: 2, height: 800, tables: [b] }]);
    expect(join(t(["Region", "2023"], 100), t(["Team", "Headcount"], 40))).toHaveLength(2);
    expect(join(t(["Region", "2023"], 600, 150), t(["Team", "2024"], 40))).toHaveLength(2);
    expect(join(t(["Region", "2023"], 600, 150), t(["EMEA", "41,300"], 40))).toHaveLength(1);
  });
  it("text on a shifted page box is read, not discarded as off-page", async () => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const d = await PDFDocument.create(), f = await d.embedFont(StandardFonts.Helvetica), p = d.addPage([600, 800]);
    p.setMediaBox(0, 1000, 600, 800);
    p.drawText("Liability is capped at USD 5000.", { x: 60, y: 1700, size: 12, font: f });
    const doc = await openPdf(Buffer.from(await d.save()), 5), r = await extractPage(doc, 1); await doc.destroy();
    expect(r.text).toContain("Liability is capped at USD 5000.");
  });
});

describe("operations", () => {
  const job = { id: "j", kind: "purge" as const, workspace_id: "w", document_id: "d", version_id: null, generation: 0, attempts: 4, max_attempts: 4 };
  it("a purge that runs out of attempts is queued again: deletion is never abandoned", async () => {
    const seen: string[] = [];
    db.query = async (sql) => { seen.push(sql); return { rows: [{ r: "dead", ok: true }] }; };
    await runJob(job, "w1"); db.query = undefined;
    expect(seen.some((s) => s.includes("queue_enqueue('purge'"))).toBe(true);
  });
  it("the worker loop survives a database error while recording a result", async () => {
    const stop = new AbortController(); let claims = 0;
    db.query = async (sql) => {
      if (sql.includes("queue_claim")) { if (++claims === 2) stop.abort(); return { rows: claims === 1 ? [job] : [] }; }
      throw new Error("connection reset");
    };
    await expect(runWorkerLoop("w1", stop.signal, { idleMs: 1 })).resolves.toBeUndefined(); db.query = undefined;
    expect(claims).toBeGreaterThanOrEqual(2);
  });
  it("an idle database connection error is handled, not thrown", async () => {
    const real = await vi.importActual<typeof import("../src/db/index.js")>("../src/db/index.js");
    expect(real.getPool().listenerCount("error")).toBeGreaterThan(0); await real.closePool();
  });
  it("a master key that is set but unusable is an error, never silently unencrypted storage", () => {
    const old = process.env.APP_MASTER_KEY; process.env.APP_MASTER_KEY = "dG9vLXNob3J0";
    expect(() => encryptionEnabled()).toThrow(/32 bytes/);
    if (old === undefined) delete process.env.APP_MASTER_KEY; else process.env.APP_MASTER_KEY = old;
  });
});
