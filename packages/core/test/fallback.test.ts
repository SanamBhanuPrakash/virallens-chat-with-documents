import { beforeEach, describe, expect, it, vi } from "vitest";
process.env.LLM_PROVIDER = "groq"; process.env.LLM_FALLBACK = "gemini"; process.env.GROQ_API_KEY = "test-groq"; process.env.GEMINI_API_KEY = "test-gemini"; process.env.AI_KILL_SWITCH = "false";
const { completeText, streamText, resetBreakers } = await import("../src/llm/index.js");

const sse = (frames: object[]) => new Response(new ReadableStream({ start(c) { for (const f of frames) c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(f)}\n\n`)); c.close(); } }), { status: 200 });
const opts = { system: "s", messages: [{ role: "user" as const, content: "q" }], maxTokens: 50 };

describe("provider fallback", () => {
  beforeEach(() => resetBreakers());   // a tripped provider is deliberately skipped; each case starts healthy
  it("falls back when the primary returns an EMPTY stream (reasoning only, no content)", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls.push(String(url).includes("groq") ? "groq" : "gemini");
      return String(url).includes("groq") ? sse([{ choices: [{ delta: { reasoning: "thinking…" } }] }]) : sse([{ candidates: [{ content: { parts: [{ text: "<<STATUS:supported>>\nOK [E1]" }] } }] }]);
    }));
    expect(await completeText(opts)).toContain("OK [E1]"); expect(calls).toEqual(["groq", "gemini"]);
  });
  it("falls back on a 429 before any text, and never splices two models after text has started", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("groq") ? new Response("{}", { status: 429 }) : sse([{ candidates: [{ content: { parts: [{ text: "from gemini" }] } }] }])));
    expect(await completeText(opts)).toBe("from gemini");
    resetBreakers();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (!String(url).includes("groq")) return sse([{ candidates: [{ content: { parts: [{ text: "whole answer" }] } }] }]);
      return new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial " } }] })}\n\n`)); setTimeout(() => c.error(new Error("connection reset")), 25); } }), { status: 200 });
    }));
    const seen: string[] = [];   // the stream stops with a typed error: nothing from a second model is appended
    await expect((async () => { for await (const t of streamText(opts)) seen.push(t); })()).rejects.toMatchObject({ code: "stream_interrupted", provider: "groq" });
    expect(seen).toEqual(["partial "]);
    expect(await completeText(opts)).toBe("whole answer");   // unseen text is discarded and the whole answer comes from one model
  });
});

describe("daily quota exhaustion", () => {
  const dailyQuota429 = () => new Response(JSON.stringify({ error: { code: 429, details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaId: "EmbedContentRequestsPerDayPerUserPerProjectPerModel-FreeTier", description: "Embed content requests per day limit exceeded" }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "38165s" }] } }), { status: 429 });
  it("embeddings fail FAST with provider_quota_exhausted instead of sleeping for hours", async () => {
    process.env.EMBEDDING_PROVIDER = "gemini";
    vi.resetModules();
    const llm = await import("../src/llm/index.js");
    vi.stubGlobal("fetch", vi.fn(async () => dailyQuota429()));
    const t0 = Date.now();
    await expect(llm.embed(["x"], "query")).rejects.toMatchObject({ code: "provider_quota_exhausted", retryable: false });
    expect(Date.now() - t0).toBeLessThan(2000);            // no backoff sleep
    expect((globalThis.fetch as any).mock.calls.length).toBe(1);
  });
  it("a per-minute 429 with a short retry delay is NOT classed as exhausted", async () => {
    const { quotaExhausted } = await import("../src/llm/index.js");
    const perMinute = new Response(JSON.stringify({ error: { details: [{ violations: [{ quotaId: "EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier" }] }, { retryDelay: "13s" }] } }), { status: 429 });
    expect(await quotaExhausted(perMinute)).toBe(false);
    expect(await quotaExhausted(dailyQuota429())).toBe(true);
  });
  it("generation falls back to the other provider when the primary's daily quota is exhausted", async () => {
    process.env.LLM_PROVIDER = "groq"; process.env.LLM_FALLBACK = "gemini";
    vi.resetModules();
    const llm = await import("../src/llm/index.js");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => String(url).includes("groq") ? dailyQuota429() : sse([{ candidates: [{ content: { parts: [{ text: "from gemini" }] } }] }])));
    expect(await llm.completeText(opts)).toBe("from gemini");
  });
});
