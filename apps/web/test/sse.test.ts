import { describe, expect, it } from "vitest";
import { SseParser } from "../src/lib/sse";

const wire = `: heartbeat\n\nevent: status\ndata: {"phase":"searching"}\n\nevent: delta\ndata: {"text":"Hello"}\n\nevent: citations_verified\ndata: {"a":\ndata: 1}\n\nevent: done\r\ndata: {}\r\n\r\n`;
describe("SseParser", () => {
  const expected = [{ event: "status", data: { phase: "searching" } }, { event: "delta", data: { text: "Hello" } }, { event: "citations_verified", data: { a: 1 } }, { event: "done", data: {} }];
  it("parses a whole stream", () => expect(new SseParser().push(wire)).toEqual(expected));
  it("is identical at EVERY chunk boundary (1-byte splits, CRLF, multi-line data, heartbeats)", () => {
    for (let size = 1; size < wire.length; size += 3) { const p = new SseParser(); const got = []; for (let i = 0; i < wire.length; i += size) got.push(...p.push(wire.slice(i, i + size))); expect(got, `size ${size}`).toEqual(expected); }
  });
  it("drops malformed JSON without crashing and keeps going", () => {
    const got = new SseParser().push("event: delta\ndata: {oops\n\nevent: done\ndata: {}\n\n"); expect(got).toEqual([{ event: "done", data: {} }]);
  });
});
