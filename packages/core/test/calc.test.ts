import { describe, it, expect } from "vitest";
import { resolveCalcs } from "../src/rag/calc.js";
import { analyzeAnswer } from "../src/rag/verify.js";
import { parseJudgement } from "../src/rag/judge.js";

const ev = [{ eid: "E1", content: "Region | Q1 | Q2 | Q3 | Q4\nEMEA | 10.9 | 11.6 | 12.4 | 13.3\nAPAC | 5.8 | 6.4 | 7.0 | 7.9\nBerlin | 41,300 | 44,900" }];
const run = (s: string) => { const c = resolveCalcs(`<<STATUS:supported>>\n${s}`, ev); return { c, a: analyzeAnswer(c.raw, ev, undefined, c.derived) }; };

describe("deterministic table arithmetic", () => {
  it("computes a sum the table does not state and shows the working", () => {
    const { c, a } = run("EMEA revenue for the year was {{sum: 10.9 | 11.6 | 12.4 | 13.3}} million. [E1]");
    expect(c.raw).toContain("48.2 (10.9 + 11.6 + 12.4 + 13.3)");
    expect(a.ok && a.text).toContain("48.2");
  });
  it("percentage change and thousands separators", () => {
    expect(run("APAC grew {{pct: 5.8 | 7.9}} across the year. [E1]").c.raw).toContain("36.2% (change 5.8 → 7.9)");
    expect(run("Berlin rose by {{diff: 44,900 | 41,300}} in revenue. [E1]").c.raw).toContain("3,600 (44,900 − 41,300)");
  });
  it("refuses an operand that is not in the cited evidence, and drops that sentence", () => {
    const { c, a } = run("EMEA revenue was {{sum: 10.9 | 99.9}} million. [E1]");
    expect(c.rejected).toBe(1); expect(c.derived).toEqual([]); expect(a.ok).toBe(false);
  });
  it("refuses a calculation with no citation", () => { expect(run("The total is {{sum: 10.9 | 11.6}}.").c.rejected).toBe(1); });
  it("a model that does its own (wrong) arithmetic is still caught by the number check", () => {
    const { a } = run("EMEA revenue for the year was 51.0 million. [E1]"); expect(a.ok).toBe(false);
  });
});

describe("judge output parsing", () => {
  it("reads verdicts", () => { expect(parseJudgement('```json\n{"supported":[true,false],"answers":"partly"}\n```', 2)).toEqual({ checked: true, supported: [true, false], answers: "partly" }); });
  it("is explicit when it could not check (never pretends)", () => {
    for (const bad of ["", "sure!", '{"supported":[true],"answers":"yes"}', "{not json"]) expect(parseJudgement(bad, 2).checked).toBe(false);
  });
});

import { chunkDocument } from "../src/extract/chunk.js";
describe("a piece of a table is never mistaken for the whole", () => {
  const rows = Array.from({ length: 30 }, (_, i) => [`Region ${i + 1}`, String(100 + i), "7"]);
  const chunks = chunkDocument([], [{ page_start: 2, page_end: 3, header: ["Region", "Revenue", "Staff"], rows, bbox: null }]).filter((c) => c.kind === "table");
  const ev = [{ eid: "E1", content: chunks[0]!.content }];
  it("split tables state which rows each piece holds", () => { expect(chunks.length).toBeGreaterThan(1); expect(chunks[0]!.content).toMatch(/\(rows 1–\d+ of 30\)/); });
  it("a total across rows of a partial table carries the caveat", () => {
    expect(resolveCalcs("Total revenue is {{sum: 100 | 101 | 102}}. [E1]", ev).raw).toMatch(/from rows 1–\d+ of 30 only/);
  });
  it("a calculation inside one row does not", () => { expect(resolveCalcs("It is {{sum: 100 | 7}}. [E1]", ev).raw).not.toContain("only"); });
  it("the row-range label itself supports no claim", () => { const a = analyzeAnswer("<<STATUS:supported>>\nThere are 30 regions listed. [E1]", ev); expect(a.ok).toBe(false); });
});
