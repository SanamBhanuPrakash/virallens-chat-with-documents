import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../src/app.js";
import { closePool, getPool, mintTicket, processIngest, signup, store, withTenantTx, type Job, type Principal } from "@virallens/core";

process.env.MOCK_LLM_DELAY_MS = "200";   // slow the stream so an abort lands mid-generation
let server: Server, base = "";
beforeAll(() => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.close(); await closePool(); });

async function readyWorkspace(): Promise<{ p: Principal; conv: string }> {
  const r = await signup(`cancel${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.com`, "a long test password");
  if (r === "exists") throw new Error("exists");
  const p = r.principal;
  const ids = await withTenantTx(p.workspaceId, async (tx) => {
    const doc = (await tx.query("INSERT INTO documents(workspace_id, display_name, name_key, generation, status) VALUES ($1,'contract.pdf','contract.pdf',1,'processing') RETURNING id", [p.workspaceId])).rows[0].id as string;
    const ver = (await tx.query("SELECT gen_random_uuid() id")).rows[0].id as string;
    const key = store.objectKey(p.workspaceId, doc, ver);
    await tx.query("INSERT INTO document_versions(id,workspace_id,document_id,version_no,generation,status,staging_key,object_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,$3,1,1,'processing','s',$4,'contract.pdf','application/pdf',1,'x', now())", [ver, p.workspaceId, doc, key]);
    await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [doc, ver]);
    return { doc, ver, key };
  });
  await store.putBytes(ids.key, readFileSync(new URL("../../../fixtures/msa.pdf", import.meta.url)), "application/pdf");
  const job: Job = { id: "00000000-0000-4000-8000-000000000000", kind: "ingest", workspace_id: p.workspaceId, document_id: ids.doc, version_id: ids.ver, generation: 1, attempts: 1, max_attempts: 4 };
  expect(await processIngest(job, async () => {})).toBe("ok");
  const conv = await withTenantTx(p.workspaceId, async (tx) => (await tx.query("INSERT INTO conversations(workspace_id) VALUES ($1) RETURNING id", [p.workspaceId])).rows[0].id as string);
  return { p, conv };
}
const counts = (p: Principal, conv: string) => withTenantTx(p.workspaceId, async (tx) => ({
  assistant: Number((await tx.query("SELECT count(*) n FROM messages WHERE conversation_id=$1 AND role='assistant'", [conv])).rows[0].n),
  user: Number((await tx.query("SELECT count(*) n FROM messages WHERE conversation_id=$1 AND role='user'", [conv])).rows[0].n),
  citations: Number((await tx.query("SELECT count(*) n FROM message_citations")).rows[0].n),
  chatUsage: Number((await tx.query("SELECT count(*) n FROM usage_events WHERE kind='chat'")).rows[0].n),
}));
async function stream(p: Principal, conv: string, ac: AbortController) {
  const ticket = await mintTicket(p, conv, process.env.WEB_ORIGIN!);
  return fetch(`${base}/v1/chat/stream`, { method: "POST", signal: ac.signal, headers: { "content-type": "application/json", origin: process.env.WEB_ORIGIN!, authorization: `Bearer ${ticket}` }, body: JSON.stringify({ conversationId: conv, question: "How much notice is needed to terminate for convenience?" }) });
}

describe("stream cancellation", () => {
  it("control: an uninterrupted stream persists exactly one verified assistant message", async () => {
    const { p, conv } = await readyWorkspace();
    const res = await stream(p, conv, new AbortController());
    const text = await res.text();
    expect(text).toContain("event: citations_verified");
    expect(await counts(p, conv)).toMatchObject({ assistant: 1, user: 1, citations: 1, chatUsage: 1 });
  });

  it("aborting after the first delta persists NO assistant message, citations or usage; the question itself is kept", async () => {
    const { p, conv } = await readyWorkspace();
    const ac = new AbortController();
    const res = await stream(p, conv, ac);
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let seen = "";
    while (!seen.includes("event: delta")) { const { value, done } = await reader.read(); if (done) break; seen += dec.decode(value); }
    expect(seen).toContain("event: delta");                     // generation really was in flight
    ac.abort();
    await reader.cancel().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 1500));   // longer than the remaining generation would have taken
    const after = await counts(p, conv);
    expect(after.assistant).toBe(0);
    expect(after.citations).toBe(0);
    expect(after.chatUsage).toBe(0);
    expect(after.user).toBe(1);
    void getPool;
  });
});
