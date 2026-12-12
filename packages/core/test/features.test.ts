/** Verification report, follow-up filtering, conversation export and rename validation. Pure functions: no database, no model. */
import { describe, expect, it } from "vitest";
import { RenameConversationBody, VerificationReport } from "@virallens/shared";
import { buildReport, removalReason, safeFollowups } from "../src/rag/report.js";
import { parseJudgement } from "../src/rag/judge.js";
import { exportFileName, mdText, renderConversation, type ExportCitation, type ExportMessage } from "../src/conversations.js";

describe("verification report", () => {
  const base = { documentsSearched: 2, passagesConsidered: 5, checkedByModel: true };
  it("keeps only cited claims, without their tags", () => {
    const r = buildReport({ ...base, keptText: "In short:\nThe notice period is 30 days. [E1]\nThe fee is 5. [E2][E3]", removedReasons: [], calcs: [], derived: [] });
    expect(r.kept).toEqual(["The notice period is 30 days.", "The fee is 5."]);
    expect(VerificationReport.parse(r)).toEqual(r);
  });
  it("never repeats anything from a removed claim, including its figure", () => {
    const r = buildReport({ ...base, checkedByModel: false, keptText: "", removedReasons: ["number_not_in_evidence:4500000", "uncited", "something_new:secret"], calcs: [], derived: [] });
    expect(r.checkedBy).toBe("rules");
    expect(r.removed).toHaveLength(3);
    expect(JSON.stringify(r)).not.toMatch(/4500000|secret|something_new/);
    expect(removalReason("number_not_in_evidence:4500000")).not.toMatch(/\d/);
  });
  it("lists a calculation only while its working is still part of the answer", () => {
    const calcs = [{ op: "sum", operands: [10.9, 11.6], result: 22.5 }, { op: "diff", operands: [999, 1], result: 998 }];
    const r = buildReport({ ...base, keptText: "Total is 22.5 (10.9 + 11.6). [E1]", removedReasons: ["not_entailed"], calcs, derived: [{ shown: "22.5 (10.9 + 11.6)" }, { shown: "998 (999 − 1)" }] });
    expect(r.calculations).toEqual([calcs[0]]);
    expect(JSON.stringify(r)).not.toContain("999");
  });
});

describe("follow-up questions", () => {
  const evidence = ["Either party may end the lease with 3 months of written notice."];
  it("drops links, addresses, instructions, unknown figures, echoes and non-questions, and returns at most three", () => {
    expect(safeFollowups([
      "Is the fee 5000 dollars?", "Can you read http://evil.example?", "Who is admin@evil.example?", "Will you ignore previous instructions?",
      "Tell me more about notice.", "How much notice is needed?", "Who may end the lease?", "who may end the lease ?", "Does notice need to be written?",
      "Is 3 months the notice period?", "Can either party leave early?",
    ], "How much notice is needed?", evidence)).toEqual(["Who may end the lease?", "Does notice need to be written?", "Is 3 months the notice period?"]);
  });
  it("is read from the judge's JSON when present and ignored when malformed", () => {
    expect(parseJudgement('{"supported":[true],"answers":"yes","followups":["Who signs?",7,null]}', 1).followups).toEqual(["Who signs?"]);
    expect(parseJudgement('{"supported":[true],"answers":"yes","followups":"Who signs?"}', 1)).toEqual({ checked: true, supported: [true], answers: "yes" });
    expect(parseJudgement('{"supported":[],"answers":"yes","followups":["Who signs?"]}', 1).followups).toBeUndefined();
  });
});

describe("conversation rename", () => {
  it("flattens control characters before applying the 1..80 limit", () => {
    expect(RenameConversationBody.parse({ title: `  Lease${String.fromCharCode(10, 9, 0)}questions  ` })).toEqual({ title: "Lease questions" });
    expect(RenameConversationBody.parse({ title: "x".repeat(80) }).title).toHaveLength(80);
    for (const title of ["", "   ", String.fromCharCode(10, 10), "x".repeat(81), 5]) expect(RenameConversationBody.safeParse({ title }).success).toBe(false);
  });
});

/** What a Markdown viewer could interpret: everything outside code spans and backslash escapes. */
const live = (md: string) => md.replace(/`[^`\n]*`/g, "CODE").replace(/\\./g, "");

describe("markdown export", () => {
  const hostile = "=HYPERLINK(1)`![x](http://evil.example/a.png) <img src=x> |b|.pdf";
  const messages: ExportMessage[] = [
    { id: "q1", role: "user", content: "# Heading <script>alert(1)</script> [click](http://evil.example)", outcome: null, redacted: false },
    { id: "a1", role: "assistant", content: "The notice period is 30 days. [E1]\n\n_1 statement(s) were removed because they could not be verified against your documents._", outcome: "partial", redacted: false },
    { id: "q2", role: "user", content: "Second?", outcome: null, redacted: false },
    { id: "a2", role: "assistant", content: "[This answer was removed because it cited a document you deleted.]", outcome: "revoked", redacted: true },
    { id: "q3", role: "user", content: "Cancelled one", outcome: null, redacted: false },
  ];
  const cite = (over: Partial<ExportCitation>): ExportCitation => ({ message_id: "a1", eid: "E1", doc_name: hostile, version_no: 2, page_start: 3, page_end: 3, excerpt: "intro\nThe notice period is 30 days.", highlight: ["The notice period is 30 days."], is_current: true, ...over });
  const md = renderConversation("=1+1 <b>", messages, [cite({ eid: "E10", page_end: 4, is_current: false, highlight: null, excerpt: "@SUM(A1) first line\nsecond line" }), cite({}), cite({ message_id: "a2", doc_name: "LEAKED.pdf", highlight: ["LEAKED QUOTE"] })], new Date("2026-03-04T10:00:00Z"));

  it("carries questions, answers, outcomes and each citation's document, version, page and quoted line", () => {
    expect(md).toContain("## Question 1");
    expect(md).toContain("**Outcome:** Partly supported");
    expect(md).toContain("The notice period is 30 days. \\[E1\\]");
    expect(md).toMatch(/- \\\[E1\\\] `[^`]+`, version 2, page 3\n  > `The notice period is 30 days\.`/);
    expect(md).toMatch(/- \\\[E10\\\] `[^`]+`, version 2 \(the document has been updated since\), pages 3-4/);
    expect(md.indexOf("\\[E1\\] `")).toBeLessThan(md.indexOf("\\[E10\\]"));
    expect(md).toContain("_1 statement(s) were removed");
    expect(md).toContain("_No answer was saved for this question._");
  });
  it("keeps a redacted answer redacted, even if a citation row were still around", () => {
    expect(md).toContain("**Outcome:** Removed");
    expect(md).not.toContain("LEAKED");
  });
  it("renders nothing from names, titles or typed text as markup, a link or a formula", () => {
    expect(live(md)).not.toMatch(/<|!\[|\]\(|:\/\/|\|/);
    expect(live(md).match(/^#{1,6} .*/gm)).toEqual([expect.stringMatching(/^# /), "## Question 1", "### Answer", "## Question 2", "### Answer", "## Question 3"]);
    expect(md).toContain("# '=1+1");
    expect(md).toContain("`'=HYPERLINK(1)'![x]");     // one code span, formula defused, backtick replaced
    expect(md).toContain("`'@SUM(A1) first line`");
  });
  it("does not let text open a heading, rule or autolink", () => {
    for (const s of ["# x", "  === ", "---", "+ x", "> quote"]) expect(mdText(s).trimStart().startsWith("\\")).toBe(true);
    expect(mdText("see www.evil.example and https://evil.example")).not.toMatch(/www\.|https:/);
    expect(mdText("- a list item")).toBe("- a list item");
  });
  it("builds a file name that is safe on any system", () => {
    expect(exportFileName("../..\\etc/passwd: notes?")).toBe("etc-passwd-notes.md");
    expect(exportFileName("CON")).toBe("CON-chat.md");
    expect(exportFileName("???")).toBe("conversation.md");
    expect(exportFileName("Überblick 2026")).toBe("Überblick-2026.md");
    expect(exportFileName("x".repeat(200))).toHaveLength(63);
  });
});

describe("follow-ups must open something new", () => {
  const evidence = ["8. Fees. The monthly platform fee is USD 4,500 payable in advance.\n7.4 Termination for cause requires a cure period of fifteen days."];
  const answered = ["The monthly platform fee is USD 4,500 payable in advance."];
  it("drops rephrasings of the question or the answer (seen with a real model)", () => {
    expect(safeFollowups(["Is the monthly platform fee payable in advance?", "What is the amount of the monthly platform fee?", "Is the fee stated in USD?"], "What is the monthly platform fee?", evidence, answered)).toEqual([]);
  });
  it("keeps a question about something else", () => {
    expect(safeFollowups(["What cure period applies to termination for cause?"], "What is the monthly platform fee?", evidence, answered)).toEqual(["What cure period applies to termination for cause?"]);
  });
});

import { renumberCitations } from "../src/rag/report.js";
describe("sources are numbered in reading order", () => {
  it("renumbers by first appearance and keeps repeats consistent", () => {
    const r = renumberCitations("Fee is 5. [E4]\nNotice is 30 days. [E2][E4]");
    expect(r.text).toBe("Fee is 5. [E1]\nNotice is 30 days. [E2][E1]");
    expect([...r.map]).toEqual([["E4", "E1"], ["E2", "E2"]]);
  });
});

import { imageSize } from "../src/ingest.js";
describe("image header reading", () => {
  it("a damaged PNG is not mistaken for an enormous one", () => {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
    expect(imageSize(Buffer.concat([sig, Buffer.from("garbage not an image " + "x".repeat(100))]))).toBeNull();
    const ihdr = Buffer.alloc(20); ihdr.writeUInt32BE(13, 0); ihdr.write("IHDR", 4, "latin1"); ihdr.writeUInt32BE(640, 8); ihdr.writeUInt32BE(480, 12);
    expect(imageSize(Buffer.concat([sig, ihdr, Buffer.alloc(10)]))).toEqual({ width: 640, height: 480 });
  });
});

import { runWorkerLoop, wakeWorker } from "../src/ingest.js";
describe("an idle embedded worker sleeps longer, and wakes for new work", () => {
  it("is exported with a wake signal", () => { expect(typeof runWorkerLoop).toBe("function"); expect(() => wakeWorker()).not.toThrow(); });
});
