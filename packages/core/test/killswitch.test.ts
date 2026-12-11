import { describe, expect, it } from "vitest";
process.env.AI_KILL_SWITCH = "true";
const { streamText, embed, ocrPage } = await import("../src/llm/index.js");

describe("AI kill switch", () => {
  it("blocks generation, embeddings and OCR with an honest, typed error before any provider call", async () => {
    process.env.EMBEDDING_PROVIDER = "gemini"; process.env.OCR_PROVIDER = "gemini";
    await expect((async () => { for await (const _ of streamText({ system: "s", messages: [{ role: "user", content: "q" }], maxTokens: 10 })) void _; })()).rejects.toMatchObject({ code: "ai_disabled" });
    await expect(embed(["x"], "doc")).rejects.toMatchObject({ code: "ai_disabled" });
    await expect(ocrPage(Buffer.from("x"))).rejects.toMatchObject({ code: "ai_disabled" });
  });
});
