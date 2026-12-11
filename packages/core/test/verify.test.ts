import { describe, it, expect } from "vitest";
import { analyzeAnswer, numbersIn, numberSupported, normalizeBrackets } from "../src/rag/verify.js";
import { rrf, diversify, identifiers, terms } from "../src/rag/retrieve.js";
import { versionGte } from "../src/db/index.js";

const table = "Table: Table 1: Revenue by region (USD thousands) (pages 1–2)\nColumns: Region | 2023 | 2024 | Growth\nRow 1: Region=North America; 2023=41,200; 2024=48,900; Growth=18.7%\nRow 2: Region=Europe; 2023=22,100; 2024=29,800; Growth=34.8%";
const ev = [{ eid: "E1", content: table }, { eid: "E2", content: "The notice period is 30 days. Termination for cause requires a cure period of fifteen days." }];

describe("analyzeAnswer", () => {
  it("keeps a supported, tagged claim", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nEurope revenue grew 34.8% in 2024 to 29,800. [E1]", ev);
    expect(r.ok && r.outcome).toBe("supported"); expect(r.ok && r.usedEids).toEqual(["E1"]);
  });
  it("revokes on a fabricated evidence id", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nThe notice period is 30 days. [E9]", ev);
    expect(r).toMatchObject({ ok: false, reason: "fabricated_evidence" });
  });
  it("drops uncited factual sentences and downgrades to partial", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nThe notice period is 30 days. [E2]\nThe company was founded in Berlin in 1998.", ev);
    expect(r.ok && r.outcome).toBe("partial"); expect(r.ok && r.dropped[0]?.reason).toBe("uncited");
  });
  it("drops a claim whose number is not in the cited evidence", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nThe notice period is 90 days. [E2]\nThe cure period is fifteen days. [E2]", ev);
    expect(r.ok && r.dropped.some((d) => d.reason.startsWith("number_not_in_evidence"))).toBe(true);
    expect(r.ok && r.text).toContain("fifteen days");
  });
  it("withholds when nothing survives", () => {
    expect(analyzeAnswer("<<STATUS:supported>>\nThe notice period is 90 days. [E2]", ev)).toMatchObject({ ok: false, reason: "no_supported_claims" });
  });
  it("accepts multi-tag and trailing-tag formats", () => {
    const r = analyzeAnswer("<<STATUS:conflicting>>\nThe notice period is 30 days. [E2, E1]\nThe cure period is fifteen days. [E2]", ev);
    expect(r.ok && r.outcome).toBe("conflicting");
  });
  it("passes insufficient through without tags", () => {
    const r = analyzeAnswer("<<STATUS:insufficient>>\nThe documents do not say.", ev);
    expect(r).toMatchObject({ ok: true, outcome: "insufficient" });
  });
});
describe("retrieval helpers", () => {
  it("RRF rewards agreement across lists", () => {
    const s = rrf([[{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]]);
    expect(s.get("b")!).toBeGreaterThan(s.get("a")!);
  });
  it("diversify caps a dominant document but not a single-doc scope", () => {
    const ranked = Array.from({ length: 10 }, (_, i) => ({ documentId: i < 8 ? "A" : "B", i }));
    expect(diversify(ranked, 10, 2).filter((x) => x.documentId === "A").length).toBeLessThanOrEqual(6);
    expect(diversify(ranked, 10, 1).length).toBe(10);
  });
  it("extracts identifiers and ignores stopwords", () => {
    expect(identifiers('What does clause 7.3 say about invoice INV-2041 and "net 30"?')).toEqual(expect.arrayContaining(["7.3", "INV-2041", "net 30"]));
    expect(terms("What is the notice period?")).toEqual(["notice", "period"]);
  });
  it("does NOT treat ordinary hyphenated words as identifiers (regression: pre-train swamped retrieval on a real paper)", () => {
    expect(identifiers("Which corpora were used to pre-train the state-of-the-art model?")).toEqual([]);
    expect(identifiers("What does ISO-27001 say about clause 7.3 and INV-2041?")).toEqual(expect.arrayContaining(["ISO-27001", "7.3", "INV-2041"]));
  });
  it("compares versions numerically, not lexicographically", () => {
    expect(versionGte("0.10.0", "0.8.0")).toBe(true); expect(versionGte("0.7.4", "0.8.0")).toBe(false); expect(versionGte("1.0.0", "0.8.0")).toBe(true);
  });
});

describe("numeric grounding understands values, scales, rounding and number words", () => {
  const supported = (claim: string, evidence: string) => numbersIn(claim).every((n) => numberSupported(n, numbersIn(evidence)));
  it("matches scale/format variants of the same value", () => {
    expect(supported("Revenue was $1.2M", "Revenue: 1,200,000")).toBe(true); expect(supported("about 1.2 million dollars", "USD 1,234,567")).toBe(true);
    expect(supported("fee of USD 4,500", "The fee is $4,500.00")).toBe(true); expect(supported("grew 34.8 percent", "Growth=34.8%")).toBe(true); expect(supported("grew by 35%", "Growth=34.8%")).toBe(true);
  });
  it("matches spelled-out numbers against digits, in both directions", () => {
    expect(supported("within thirty days", "within 30 days")).toBe(true); expect(supported("within 60 days", "sixty (60) days notice")).toBe(true); expect(supported("twenty-five employees", "25 employees")).toBe(true); expect(supported("two hundred units", "200 units")).toBe(true);
  });
  it("REJECTS different values, including hallucinated number words", () => {
    expect(supported("within forty days", "within 30 days")).toBe(false); expect(supported("$1.3M", "1,200,000")).toBe(false); expect(supported("90 days", "30 days")).toBe(false); expect(supported("revenue of 12 million", "revenue of 1.2 million")).toBe(false);
  });
  it("keeps a paraphrased, correctly cited answer and flags it instead of deleting it", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nStaff headcount reached twenty-five people by year end. [E1]", [{ eid: "E1", content: "Employees: 25 at year end. Hiring continues." }]);
    expect(r.ok && r.outcome).toBe("supported");
  });
  it("still drops a cited sentence whose number the document never states", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nThe notice period is forty days. [E2]\nThe cure period is fifteen days. [E2]", ev);
    expect(r.ok && r.dropped.some((d) => d.reason.startsWith("number_not_in_evidence:40"))).toBe(true);
  });
});

describe("real-model regressions (found by the live evaluation, invisible to the extractive mock)", () => {
  it("a short tagged answer is a claim, not a heading: 'USD 4,500. [E1]' is kept", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nUSD 4,500. [E1]", [{ eid: "E1", content: "The monthly platform fee is USD 4,500 payable in advance." }]);
    expect(r.ok && r.usedEids).toEqual(["E1"]);
  });
  it("a short answer with a WRONG number is dropped, not waved through as a heading", () => {
    expect(analyzeAnswer("<<STATUS:supported>>\nUSD 5,000. [E1]", [{ eid: "E1", content: "The monthly platform fee is USD 4,500 payable in advance." }])).toMatchObject({ ok: false });
  });
  it("a number-free uncited fragment is still just a lead-in", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nIn short:\nThe fee is USD 4,500. [E1]", [{ eid: "E1", content: "The fee is USD 4,500." }]);
    expect(r.ok && r.text).toContain("In short:");
  });
});

describe("citation tag formats from real models", () => {
  it("accepts 【E1】 (fullwidth lenticular brackets, seen from gpt-oss) exactly like [E1]", () => {
    const r = analyzeAnswer("<<STATUS:supported>>\nThe Middle East region had the highest growth in 2024, at 35.5%【E1】.", [{ eid: "E1", content: "Region=Middle East; 2023=3,100; 2024=4,200; Growth=35.5%" }]);
    expect(r.ok && r.usedEids).toEqual(["E1"]); expect(r.ok && r.text).toContain("[E1]");
  });
  it("accepts ［E1］ and multi-tag 【E1, E2】 and still rejects a fabricated 【E9】", () => {
    const ev2 = [{ eid: "E1", content: "The notice period is 30 days." }, { eid: "E2", content: "Notice must be written." }];
    expect(analyzeAnswer("<<STATUS:supported>>\nThe notice period is 30 days［E1］.", ev2)).toMatchObject({ ok: true });
    expect(analyzeAnswer("<<STATUS:supported>>\nThe notice period is 30 days 【E1, E2】.", ev2)).toMatchObject({ ok: true });
    expect(analyzeAnswer("<<STATUS:supported>>\nThe notice period is 30 days 【E9】.", ev2)).toMatchObject({ ok: false, reason: "fabricated_evidence" });
  });
  it("normalizeBrackets is single-character, so it is safe on arbitrary stream chunk boundaries", () => {
    const stream = ["The fee is 4,500 【", "E1", "】."]; expect(stream.map(normalizeBrackets).join("")).toBe("The fee is 4,500 [E1].");
  });
});

describe("name-aware retrieval helpers", () => {
  it("a question can name a document loosely, with stemming and one typo", async () => {
    const { namedIn, nameTokens, OVERVIEW_RE } = await import("../src/rag/retrieve.js");
    expect(nameTokens("PROJECT_PLAN.md")).toEqual(["project", "plan"]); expect(nameTokens("AnnualReport2024.pdf")).toEqual(["annual", "report", "2024"]);
    expect(namedIn("explain me about the project", "PROJECT_PLAN.md")).toBe(true);
    expect(namedIn("explain me about the projct", "PROJECT_PLAN.md")).toBe(true);          // one typo
    expect(namedIn("what does the annual report say", "Annual Report 2024.pdf")).toBe(true);
    expect(namedIn("what is the notice period", "PROJECT_PLAN.md")).toBe(false);
    expect(OVERVIEW_RE.test("explain me about the project")).toBe(true); expect(OVERVIEW_RE.test("what is the monthly fee")).toBe(false);
  });
});
