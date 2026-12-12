import { beforeEach, describe, expect, it, vi } from "vitest";
Object.assign(process.env, { LLM_PROVIDER: "groq", LLM_FALLBACK: "gemini", GROQ_API_KEY: "test-groq", GEMINI_API_KEY: "test-gemini", AI_KILL_SWITCH: "false", EMBEDDING_PROVIDER: "gemini", LLM_FIRST_TOKEN_TIMEOUT_MS: "60", LLM_IDLE_TIMEOUT_MS: "60", EMBED_TIMEOUT_MS: "60" });
const llm = await import("../src/llm/index.js");

const enc = new TextEncoder();
const sse = (frames: object[]) => new Response(new ReadableStream({ start(c) { for (const f of frames) c.enqueue(enc.encode(`data: ${JSON.stringify(f)}\n\n`)); c.close(); } }), { status: 200 });
const groqText = (t: string) => sse([{ choices: [{ delta: { content: t } }] }, { choices: [], usage: { prompt_tokens: 11, completion_tokens: 2 } }]);
const geminiText = (t: string) => sse([{ candidates: [{ content: { parts: [{ text: t }] } }] }]);
/** A response that sends `first` (if any) and then says nothing until the request is aborted, like a stalled provider. */
const stall = (signal: AbortSignal, first?: object) => new Response(new ReadableStream({ start(c) { if (first) c.enqueue(enc.encode(`data: ${JSON.stringify(first)}\n\n`)); signal.addEventListener("abort", () => c.error(signal.reason), { once: true }); } }), { status: 200 });
const opts = { system: "SECRET-SYSTEM-TEXT", messages: [{ role: "user" as const, content: "SECRET-QUESTION" }], maxTokens: 50, purpose: "answer" };
let calls: { who: string; body: any }[] = [];
const serve = (handler: (who: "groq" | "gemini", signal: AbortSignal, n: number) => Response | Promise<Response>) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const who = String(url).includes("groq") ? "groq" as const : "gemini" as const;
    calls.push({ who, body: JSON.parse(String(init.body)) });
    return handler(who, init.signal!, calls.filter((c) => c.who === who).length);
  }));
beforeEach(() => { llm.resetBreakers(); calls = []; process.env.LLM_FALLBACK = "gemini"; });

describe("generation harness", () => {
  it("gives up on a silent provider after the first-token deadline and uses the other one", async () => {
    serve((who, signal) => who === "groq" ? stall(signal) : geminiText("from gemini"));
    const t0 = Date.now();
    expect(await llm.completeText(opts)).toBe("from gemini");
    expect(Date.now() - t0).toBeLessThan(1500);
  });
  it("an idle stream after some text is interrupted, not treated as complete", async () => {
    serve((who, signal) => who === "groq" ? stall(signal, { choices: [{ delta: { content: "half " } }] }) : geminiText("whole"));
    await expect((async () => { for await (const _ of llm.streamText(opts)) void _; })()).rejects.toMatchObject({ code: "stream_interrupted" });
  });
  it("an error frame part-way is an interruption", async () => {
    serve((who) => who === "groq" ? sse([{ choices: [{ delta: { content: "half " } }] }, { error: { message: "boom" } }]) : geminiText("whole"));
    expect(await llm.completeText(opts)).toBe("whole");
  });
  it("skips a rate-limited provider on the next call", async () => {
    serve((who) => who === "groq" ? new Response("{}", { status: 429, headers: { "retry-after": "30" } }) : geminiText("ok"));
    expect(await llm.completeText(opts)).toBe("ok");
    expect(await llm.completeText(opts)).toBe("ok");
    expect(calls.map((c) => c.who)).toEqual(["groq", "gemini", "gemini"]);
  });
  it("with no other provider, retries once after the delay Retry-After asks for", async () => {
    process.env.LLM_FALLBACK = "none";
    vi.resetModules();
    const solo = await import("../src/llm/index.js");
    serve((_who, _s, n) => n === 1 ? new Response("{}", { status: 503, headers: { "retry-after": "1" } }) : groqText("second time"));
    const t0 = Date.now();
    expect(await solo.completeText(opts)).toBe("second time");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950);
    calls = [];
    serve(() => new Response("{}", { status: 429, headers: { "retry-after": "600" } }));
    await expect(solo.completeText(opts)).rejects.toMatchObject({ code: "provider_quota_exhausted" });
    expect(calls).toHaveLength(1);   // never sleeps for minutes
  });
  it("sends a low temperature and a bounded budget, and logs one line per call without any prompt text", async () => {
    const lines: string[] = [];
    const spy = [vi.spyOn(console, "log"), vi.spyOn(console, "warn")].map((s) => s.mockImplementation((x: unknown) => void lines.push(String(x))));
    serve(() => groqText("ok"));
    await llm.completeText(opts);
    spy.forEach((s) => s.mockRestore());
    expect(calls[0]!.body).toMatchObject({ temperature: 0.1, max_completion_tokens: 306, stream_options: { include_usage: true } });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ msg: "llm call", kind: "generate", provider: "groq", purpose: "answer", ok: true, inTokens: 11, outTokens: 2 });
    expect(lines[0]).not.toContain("SECRET");
  });
});

describe("embedding harness", () => {
  it("times out, and after the provider's daily quota is used up fails at once without calling it", async () => {
    serve((_who, signal) => new Promise<Response>((_r, rej) => signal.addEventListener("abort", () => rej(signal.reason), { once: true })));
    const t0 = Date.now();
    await expect(llm.embed(["x"], "query")).rejects.toMatchObject({ code: "provider_unreachable" });
    expect(Date.now() - t0).toBeLessThan(2500);
    calls = [];
    serve(() => new Response("{}", { status: 429, headers: { "retry-after": "3600" } }));
    await expect(llm.embed(["x"], "doc")).rejects.toMatchObject({ code: "provider_quota_exhausted" });
    await expect(llm.embed(["y"], "query")).rejects.toMatchObject({ code: "provider_quota_exhausted" });
    expect(calls).toHaveLength(1);
  });
});
