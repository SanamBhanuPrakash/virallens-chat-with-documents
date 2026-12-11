import { describe, it, expect } from "vitest";
import { analyzeAnswer } from "../src/rag/verify.js";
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
  it("compares versions numerically, not lexicographically", () => {
    expect(versionGte("0.10.0", "0.8.0")).toBe(true); expect(versionGte("0.7.4", "0.8.0")).toBe(false); expect(versionGte("1.0.0", "0.8.0")).toBe(true);
  });
});
