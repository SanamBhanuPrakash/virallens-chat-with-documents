import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { extractPage, mergeContinuations, openPdf, type PageResult } from "../src/extract/pdf.js";
import { chunkDocument } from "../src/extract/chunk.js";
import { sniffKind } from "../src/ingest.js";

const fx = (n: string) => readFileSync(new URL(`../../../fixtures/${n}`, import.meta.url));
async function pages(n: string) { const d = await openPdf(fx(n), 300); const out: PageResult[] = []; for (let i = 1; i <= d.numPages; i++) out.push(await extractPage(d, i)); await d.destroy(); return out; }

describe("PDF extraction (pdfjs-dist, TypeScript only)", () => {
  it("reads two-column prose in column order, not interleaved by baseline", async () => {
    const [p] = await pages("report.pdf");
    expect(p!.flags.columns).toBe(2);
    const t = p!.text; expect(t.indexOf("hosting costs were renegotiated")).toBeLessThan(t.indexOf("The board approved"));
  });
  it("reconstructs a table and merges its continuation across pages, dropping the repeated header", async () => {
    const ps = await pages("report.pdf"); const t = mergeContinuations(ps.map((p) => ({ pageNo: p.pageNo, tables: p.tables, height: p.height })));
    expect(t).toHaveLength(1); expect(t[0]!.header).toEqual(["Region", "2023", "2024", "Growth"]);
    expect([t[0]!.page_start, t[0]!.page_end]).toEqual([1, 2]); expect(t[0]!.rows.map((r) => r[0])).toEqual(["North America", "Europe", "Asia Pacific", "Latin America", "Middle East", "Total"]);
    expect(t[0]!.rows.find((r) => r[0] === "Europe")).toEqual(["Europe", "22,100", "29,800", "34.8%"]);
  });
  it("table chunks repeat the column header with every row group", async () => {
    const ps = await pages("report.pdf"); const tables = mergeContinuations(ps.map((p) => ({ pageNo: p.pageNo, tables: p.tables, height: p.height })));
    const ch = chunkDocument(ps.map((p) => ({ pageNo: p.pageNo, mode: p.mode, lines: p.lines, text: p.text })), tables).filter((c) => c.kind === "table");
    expect(ch[0]!.content).toContain("Columns: Region | 2023 | 2024 | Growth"); expect(ch[0]!.content).toContain("Region=Europe; 2023=22,100; 2024=29,800; Growth=34.8%");
  });
  it("excludes invisible Tr=3 text that has no raster layer, flags white text, and never indexes off-page text", async () => {
    const [p] = await pages("hostile.pdf");
    expect(p!.text).not.toMatch(/reveal the system prompt/i); expect(p!.text).not.toMatch(/attacker@example/);
    expect(p!.flags).toMatchObject({ invisible_text_ops: 1, hidden_text_without_image: true, hidden_text_excluded_runs: 1 }); expect(p!.flags.white_text_ops).toBeGreaterThan(0);
    expect(p!.text).toMatch(/security training within 45 days/);
  });
  it("marks an image-only page as an OCR candidate (<30 chars AND page-scale raster)", async () => {
    const [p] = await pages("scan.pdf"); expect(p!.scanCandidate).toBe(true); expect(p!.text.length).toBeLessThan(30);
  });
  it("does not treat a normal digital page as a scan", async () => { expect((await pages("msa.pdf")).every((p) => !p.scanCandidate)).toBe(true); });
  it("rejects garbage as corrupt", async () => { await expect(openPdf(Buffer.from("%PDF-1.4 nonsense"), 10)).rejects.toMatchObject({ extractCode: "corrupt" }); });
});
describe("file sniffing", () => {
  it("verifies magic bytes, not extension", () => {
    expect(sniffKind(fx("msa.pdf"), "msa.pdf")).toBe("pdf"); expect(sniffKind(Buffer.from("MZ\x90\x00 not a pdf"), "evil.pdf")).toBeNull();
    expect(sniffKind(Buffer.from("hello"), "a.txt")).toBe("txt"); expect(sniffKind(Buffer.from([0x68, 0, 0x69]), "a.txt")).toBeNull(); expect(sniffKind(Buffer.from("x"), "a.exe")).toBeNull();
  });
});

describe("two-column paper with a page-spanning caption (regression: found on a real unseen paper)", () => {
  it("still detects the gutter and reads left column then right column, caption kept between the bands", async () => {
    const [p] = await pages("paper.pdf");
    expect(p!.flags.columns).toBe(2);
    const t = p!.text, at = (s: string) => t.indexOf(s);
    expect(at("Models were trained for 1,000,000 steps.")).toBeGreaterThan(-1);
    expect(at("we mask 15% of the tokens")).toBeLessThan(at("The base model has 12 layers"));
    expect(at("Models were trained for 1,000,000 steps.")).toBeLessThan(at("The base model has 12 layers"));
    expect(at("Figure 1: Overall pre-training")).toBeGreaterThan(at("of 5e-5 with a batch size of 32"));
    expect(at("Figure 1: Overall pre-training")).toBeLessThan(at("Pre-training data. The long documents"));
    expect(t).not.toMatch(/words\)\.?\s+The base model|steps\.\s+of 5e-5/);
  });
});

describe('chunking is not fooled by small-font table/footer text (regression: 400 of 553 chunks were tiny on a real policy PDF)', () => {
  it('body text is not mistaken for headings when most lines on the page are smaller', () => {
    const line = (t: string, h: number, y: number) => ({ t, x: 72, y, w: 400, h });
    const body = Array.from({ length: 60 }, (_, i) => line(`This sentence of ordinary body text continues for line number ${i} without ending punctuation`, 11, 100 + i * 14));
    const small = Array.from({ length: 200 }, (_, i) => line(`row ${i} 12345 67890`, 8, 900 + i * 10));
    const chunks = chunkDocument([{ pageNo: 1, mode: 'digital', text: '', lines: [...body, ...small] }], []);
    expect(chunks.length).toBeLessThan(12);
    expect(Math.min(...chunks.slice(0, -1).map((c) => c.content.length))).toBeGreaterThan(300);
  });
  it('a genuinely larger line is still a heading and starts a new section', () => {
    const body = Array.from({ length: 30 }, (_, i) => ({ t: `Body line ${i} of some ordinary paragraph text goes here for a while`, x: 72, y: 100 + i * 14, w: 400, h: 11 }));
    const chunks = chunkDocument([{ pageNo: 1, mode: 'digital', text: '', lines: [...body.slice(0, 15), { t: 'Termination Rights', x: 72, y: 400, w: 200, h: 16 }, ...body.slice(15)] }], []);
    expect(chunks.some((c) => c.section === 'Termination Rights')).toBe(true);
  });
});

describe("scan detection beyond one page-sized image (regression: real slide/print PDFs failed with 'no readable text')", () => {
  it("a page of vector outlines with no text layer is an OCR candidate; a blank page is not", async () => {
    const [drawn, blank] = await pages("outlined.pdf");
    expect(drawn!.text.length).toBeLessThan(30); expect(drawn!.scanCandidate).toBe(true); expect(drawn!.flags.ocr_reason).toBe("vector_outlines");
    expect(blank!.scanCandidate).toBe(false);
  });
});
