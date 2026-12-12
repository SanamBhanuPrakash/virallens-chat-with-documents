import { describe, expect, it } from "vitest";
import { ALL, fromTicked, scopeProblem, toApiScope } from "../src/lib/scope";

const ready = [{ id: "a", collection_id: "f" }, { id: "b", collection_id: "f" }, { id: "c", collection_id: null }];
describe("question scope", () => {
  it("is All when everything is ticked and a folder when exactly its files are", () => {
    expect(fromTicked(new Set(["a", "b", "c"]), ready)).toBe(ALL);
    expect(toApiScope(fromTicked(new Set(["a", "b"]), ready), ready)).toEqual({ type: "collection", id: "f" });
    expect(fromTicked(new Set(["a"]), ready)).toEqual({ kind: "files", ids: ["a"] });
  });
  it("never widens an empty selection, including one whose files were all deleted", () => {
    expect(scopeProblem(fromTicked(new Set(), ready), ready)).toBe("Nothing selected.");
    expect(scopeProblem({ kind: "files", ids: ["gone"] }, ready)).toBe("Nothing selected.");
  });
});
