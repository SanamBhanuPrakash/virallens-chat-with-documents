import { afterEach, describe, expect, it, vi } from "vitest";
import { clearDrafts, draftKey, draftOwner, moveDraft, readDraft, writeDraft } from "@/lib/drafts";
import { isFilePaste, pastedFiles, pastedName } from "@/lib/paste";
import { plainCites, removedByReason, working } from "@/lib/report";

const file = (name: string, type: string) => ({ name, type });

describe("paste to upload", () => {
  it("uploads files and screenshots", () => {
    expect(isFilePaste([file("image.png", "image/png")], "")).toBe(true);
    expect(isFilePaste([file("a.pdf", "application/pdf")], "anything")).toBe(true);
  });
  it("leaves text alone, including the picture Office puts beside copied cells", () => {
    expect(isFilePaste([], "words")).toBe(false);
    expect(isFilePaste([file("image.png", "image/png")], "cell A\tcell B")).toBe(false);
  });
  it("treats an image copied as a file, with its own name as text, as a file", () => {
    expect(isFilePaste([file("scan.jpg", "image/jpeg")], "/Users/x/scan.jpg")).toBe(true);
  });
  it("gives anonymous screenshots distinct names and keeps real names", () => {
    const when = new Date(2026, 0, 2, 3, 4, 5);
    expect(pastedName("image.png", 0, when)).toBe("Pasted image 2026-01-02 03.04.05.png");
    expect(pastedName("image.PNG", 1, when)).toBe("Pasted image 2026-01-02 03.04.05 (2).png");
    expect(pastedName("lease.png", 0, when)).toBe("lease.png");
    const data = { files: [new File(["x"], "image.png", { type: "image/png" })], getData: () => "" } as unknown as DataTransfer;
    expect(pastedFiles(data, when)[0]!.name).toBe("Pasted image 2026-01-02 03.04.05.png");
  });
});

describe("drafts", () => {
  const stub = () => {
    const m = new Map<string, string>();
    const store = new Proxy({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }, { ownKeys: () => [...m.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
    vi.stubGlobal("localStorage", store); return m;
  };
  afterEach(() => vi.unstubAllGlobals());
  it("is scoped by account and conversation and never stores the address", () => {
    expect(draftKey(draftOwner("A@example.com"), null)).toBe(draftKey(draftOwner("a@example.com"), null));
    expect(draftOwner("a@example.com")).not.toBe(draftOwner("b@example.com"));
    expect(draftKey(draftOwner("a@example.com"), "c1")).not.toContain("example");
  });
  it("follows a conversation that has just been created, and is erased on sign-out", () => {
    const m = stub(); m.set("vl-theme", "dark");
    writeDraft("vl-draft:o:new", "typed"); moveDraft("vl-draft:o:new", "vl-draft:o:c1");
    expect([readDraft("vl-draft:o:new"), readDraft("vl-draft:o:c1")]).toEqual(["", "typed"]);
    clearDrafts(); expect([...m.keys()]).toEqual(["vl-theme"]);
  });
  it("survives storage that refuses", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("full"); } });
    expect(() => writeDraft("k", "v")).not.toThrow(); expect(readDraft("k")).toBe("");
  });
});

describe("why this answer", () => {
  it("shows the working for each operation", () => {
    expect(working({ op: "sum", operands: [10.9, 11.6, 12.4], result: 34.9 })).toBe("10.9 + 11.6 + 12.4 = 34.9");
    expect(working({ op: "diff", operands: [-5, -8], result: 3 })).toBe("(−5) − (−8) = 3");
    expect(working({ op: "avg", operands: [1, 2, 3], result: 2 })).toBe("average of 1, 2, 3 = 2");
    expect(working({ op: "max", operands: [1200, 900], result: 1200 })).toBe("largest of 1,200, 900 = 1,200");
    expect(working({ op: "pct", operands: [41.7, 48.2], result: 15.6 })).toBe("change from 41.7 to 48.2 = 15.6%");
  });
  it("says each removal reason once, with its count", () => {
    expect(removedByReason([{ reason: "A." }, { reason: "B." }, { reason: "A." }])).toEqual([{ reason: "A.", count: 2 }, { reason: "B.", count: 1 }]);
  });
  it("turns evidence tags into plain numbers", () => { expect(plainCites("Sixty days [E1][E12]")).toBe("Sixty days [1][12]"); });
});
