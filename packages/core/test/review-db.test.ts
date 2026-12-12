/** Regressions for deletion, versioning, race and privacy defects. Uses the real database and object storage, but `queue_enqueue` is
 *  swallowed so nothing reaches the shared job queue (a running worker must never pick up test jobs). */
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

const hooks = vi.hoisted(() => ({ afterPut: undefined as undefined | ((key: string) => Promise<void>), llm: [] as { system: string; messages: { content: string }[] }[] }));
vi.mock("../src/db/index.js", async (orig) => {
  const m = await orig<typeof import("../src/db/index.js")>();
  const quiet = (tx: any) => new Proxy(tx, { get: (t, p) => p === "query" ? (sql: unknown, args: unknown) => String(sql).includes("queue_enqueue") ? Promise.resolve({ rows: [], rowCount: 0 }) : t.query(sql, args) : Reflect.get(t, p) });
  return { ...m, withTenantTx: (ws: string, fn: (tx: any) => Promise<unknown>) => m.withTenantTx(ws, (tx) => fn(quiet(tx))) };
});
vi.mock("../src/storage.js", async (orig) => {
  const m = await orig<typeof import("../src/storage.js")>();
  return { ...m, putBytes: async (k: string, b: Buffer, t: string) => { await m.putBytes(k, b, t); await hooks.afterPut?.(k); } };
});
vi.mock("../src/llm/index.js", async (orig) => {
  const m = await orig<typeof import("../src/llm/index.js")>();
  return { ...m, streamText: async function* (o: any) { hooks.llm.push(o); yield* m.streamText(o); } };
});

process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");
const { signup } = await import("../src/auth.js");
const { closePool, getPool, withTenantTx } = await import("../src/db/index.js");
const docs = await import("../src/documents.js");
const account = await import("../src/account.js");
const { processIngest, processPurge } = await import("../src/ingest.js");
const { runChat } = await import("../src/rag/chat.js");
const store = await import("../src/storage.js");
const { unwrapDek, openObject } = await import("../src/crypto.js");
const { localEmbed } = await import("../src/llm/index.js");
const pgvector = (await import("pgvector/pg")).default;
type P = import("../src/auth.js").Principal;

afterAll(async () => { await closePool(); });

const PW = "a long test password";
async function user(): Promise<P> {
  const r = await signup(`rv${Date.now()}${randomBytes(4).toString("hex")}@example.com`, PW);
  if (r === "exists") throw new Error("exists");
  return r.principal;
}
const q = (p: P, sql: string, args: unknown[] = []) => withTenantTx(p.workspaceId, async (tx) => (await tx.query(sql, args)).rows);
const body = (s: string) => Buffer.from(s);
async function intent(p: P, name: string, content: Buffer, extra: Partial<Parameters<typeof docs.createUploadIntent>[1]> = {}) {
  const { createHash } = await import("node:crypto");
  const r: any = await docs.createUploadIntent(p, { filename: name, size: content.length, sha256: createHash("sha256").update(content).digest("hex"), mode: "new", ...extra });
  const [v] = await q(p, "SELECT staging_key FROM document_versions WHERE id=$1", [r.versionId]);
  await store.putBytes(v.staging_key, content, "text/plain");
  return r as { documentId: string; versionId: string };
}
/** A ready, searchable document inserted directly (no worker involved). */
async function readyDoc(p: P, name: string, content: string) {
  return withTenantTx(p.workspaceId, async (tx) => {
    const doc = (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,generation,status) VALUES ($1,$2,$2,1,'ready') RETURNING id", [p.workspaceId, name])).rows[0].id as string;
    const version = await addVersion(tx, p, doc, 1, content);
    return { doc, version };
  });
}
async function addVersion(tx: any, p: P, doc: string, no: number, content: string) {
  const ver = (await tx.query("INSERT INTO document_versions(workspace_id,document_id,version_no,generation,status,staging_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,$3,$3,'ready','s','f.txt','text/plain',1,'x',now()) RETURNING id", [p.workspaceId, doc, no])).rows[0].id as string;
  await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [doc, ver]);
  await tx.query("INSERT INTO document_chunks(workspace_id,document_id,version_id,ord,kind,page_start,page_end,content,embedding,embedding_model) VALUES ($1,$2,$3,0,'text',1,1,$4,$5,'local-hash-v1')", [p.workspaceId, doc, ver, content, pgvector.toSql(localEmbed(content))]);
  return ver;
}
const conversation = async (p: P) => (await q(p, "INSERT INTO conversations(workspace_id) VALUES ($1) RETURNING id", [p.workspaceId]))[0].id as string;
const ask = async (p: P, conv: string, question: string, signal = new AbortController().signal, on?: (e: string, d: any) => void) => {
  const events: [string, any][] = [];
  await runChat(p, { conversationId: conv, question }, (e, d) => { events.push([e, d]); on?.(e, d); }, signal);
  return events;
};
const QUESTION = "How long is the termination notice period in the agreement?";
const NOTICE = "The termination notice period in the agreement is thirty days.";

describe("delete means gone", () => {
  it("answers and excerpts citing a deleted document are removed with the tombstone, not only when the purge job eventually runs", async () => {
    const p = await user(), d = await readyDoc(p, "a.txt", NOTICE), conv = await conversation(p);
    expect((await ask(p, conv, QUESTION)).some(([e]) => e === "citations_verified")).toBe(true);
    await docs.deleteDocument(p, d.doc);
    expect(await q(p, "SELECT 1 FROM message_citations WHERE document_id=$1", [d.doc])).toHaveLength(0);
    const msgs = await q(p, "SELECT content, outcome FROM messages WHERE conversation_id=$1 AND role='assistant'", [conv]);
    expect(msgs[0].content).not.toMatch(/thirty days/);
    expect(msgs[0].outcome).toBe("revoked");
    expect(JSON.stringify(await account.exportData(p))).not.toMatch(/notice period in the agreement is thirty/);
  });
  it("purge removes objects the version row never recorded (finalize interrupted after the copy was written)", async () => {
    const p = await user(), d = await readyDoc(p, "o.txt", NOTICE);
    const key = store.objectKey(p.workspaceId, d.doc, d.version);
    await store.putBytes(key, body("orphaned copy"), "text/plain");
    await q(p, "UPDATE documents SET deleted_at=now(), purge_state='pending' WHERE id=$1", [d.doc]);
    await processPurge({ id: "x", kind: "purge", workspace_id: p.workspaceId, document_id: d.doc, version_id: null, generation: 0, attempts: 1, max_attempts: 4 }, async () => {});
    expect(await store.head(key)).toBeNull();
  });
  it("a finalize refused for a name conflict leaves no frozen copy behind", async () => {
    const p = await user();
    const a = await intent(p, "same.txt", body("first file"), { mode: "auto" }), b = await intent(p, "same.txt", body("second file"), { mode: "auto" });
    await docs.finalizeVersion(p, a.documentId, a.versionId);
    await expect(docs.finalizeVersion(p, b.documentId, b.versionId)).rejects.toMatchObject({ code: "name_conflict" });
    expect(await store.head(store.objectKey(p.workspaceId, b.documentId, b.versionId))).toBeNull();
  });
  it("a purge that overtakes ingestion does not leave a rendered page thumbnail behind", async () => {
    const p = await user(), d = await readyDoc(p, "t.pdf", "x".repeat(30));
    const key = store.objectKey(p.workspaceId, d.doc, d.version);
    await store.putBytes(key, readFileSync(new URL("../../../fixtures/msa.pdf", import.meta.url)), "application/pdf");
    await q(p, "UPDATE document_versions SET object_key=$2, original_filename='t.pdf', status='stored' WHERE id=$1", [d.version, key]);
    let purged = false;
    const out = await processIngest({ id: "x", kind: "ingest", workspace_id: p.workspaceId, document_id: d.doc, version_id: d.version, generation: 1, attempts: 1, max_attempts: 4 }, async () => {
      if (purged) return; purged = true;
      await q(p, "UPDATE documents SET deleted_at=now(), purge_state='pending' WHERE id=$1", [d.doc]);
      await processPurge({ id: "y", kind: "purge", workspace_id: p.workspaceId, document_id: d.doc, version_id: null, generation: 0, attempts: 1, max_attempts: 4 }, async () => {});
    });
    expect(out).toBe("stale");
    expect(await store.head(`${key}.thumb.png`)).toBeNull();
  });
  it("account deletion erases collections too", async () => {
    const p = await user(); await q(p, "INSERT INTO collections(workspace_id,name) VALUES ($1,'Project Falcon acquisition')", [p.workspaceId]);
    await account.deleteAccount(p, PW);
    expect(await q(p, "SELECT 1 FROM collections")).toHaveLength(0);
  });
});

describe("newer versions must not leak old answers", () => {
  it("answers built on a superseded version are not replayed to the model as conversation history", async () => {
    const p = await user(), d = await readyDoc(p, "v.txt", NOTICE), conv = await conversation(p);
    await ask(p, conv, QUESTION);
    await withTenantTx(p.workspaceId, (tx) => addVersion(tx, p, d.doc, 2, "The termination notice period in the agreement is ninety days."));
    hooks.llm.length = 0;
    await ask(p, conv, "And what about the termination notice period in the agreement now?");
    const sent = JSON.stringify(hooks.llm.at(-1)!.messages);
    expect(sent).not.toMatch(/thirty days/);
  });
  it("an older upload finalized after a newer one does not take over", async () => {
    const p = await user();
    const v1 = await intent(p, "r.txt", body("version one")); await docs.finalizeVersion(p, v1.documentId, v1.versionId);
    const v2 = await intent(p, "r.txt", body("version two (stale)"), { mode: "replace", targetDocumentId: v1.documentId });
    const v3 = await intent(p, "r.txt", body("version three (latest)"), { mode: "replace", targetDocumentId: v1.documentId });
    await docs.finalizeVersion(p, v3.documentId, v3.versionId);
    await expect(docs.finalizeVersion(p, v2.documentId, v2.versionId)).rejects.toMatchObject({ status: 409 });
    expect((await q(p, "SELECT current_version_id FROM documents WHERE id=$1", [v1.documentId]))[0].current_version_id).toBe(v3.versionId);
  });
  it("replacing a document with a differently named file moves the duplicate-detection key with it", async () => {
    const p = await user();
    const v1 = await intent(p, "old-name.txt", body("one")); await docs.finalizeVersion(p, v1.documentId, v1.versionId);
    const v2 = await intent(p, "new-name.txt", body("two"), { mode: "replace", targetDocumentId: v1.documentId }); await docs.finalizeVersion(p, v2.documentId, v2.versionId);
    expect((await q(p, "SELECT name_key FROM documents WHERE id=$1", [v1.documentId]))[0].name_key).toBe("new-name.txt");
  });
});

describe("races, quotas, cancellation, brute force", () => {
  it("two concurrent finalize calls never leave an object sealed with a key that was not stored", async () => {
    const p = await user(), v = await intent(p, "c.txt", body("concurrent finalize"));
    const final = store.objectKey(p.workspaceId, v.documentId, v.versionId);
    let n = 0, bPut!: () => void, aDone!: () => void;
    const bHasPut = new Promise<void>((r) => (bPut = r)), aFinished = new Promise<void>((r) => (aDone = r));
    hooks.afterPut = async (k) => { if (k !== final) return; if (++n === 1) await bHasPut; else { bPut(); await aFinished; } };
    const one = docs.finalizeVersion(p, v.documentId, v.versionId), two = docs.finalizeVersion(p, v.documentId, v.versionId);
    await Promise.race([one, two]); aDone(); await Promise.all([one, two]); hooks.afterPut = undefined;
    const [row] = await q(p, "SELECT wrapped_key FROM document_versions WHERE id=$1", [v.versionId]);
    expect(openObject(unwrapDek(row.wrapped_key), final, await store.getBytes(final)).toString()).toBe("concurrent finalize");
  });
  it("abandoned uploads do not consume the document quota forever", async () => {
    const p = await user(); await getPool().query("UPDATE workspaces SET max_docs=1 WHERE id=$1", [p.workspaceId]);
    const first = await intent(p, "ghost.txt", body("never finalized"));
    await q(p, "UPDATE document_versions SET intent_expires_at = now() - interval '1 hour' WHERE id=$1", [first.versionId]);
    await expect(intent(p, "real.txt", body("real"))).resolves.toMatchObject({ documentId: expect.any(String) });
  });
  it("cancelling while the answer is being verified persists no assistant message", async () => {
    const p = await user(); await readyDoc(p, "a.txt", NOTICE); const conv = await conversation(p); const ac = new AbortController();
    await ask(p, conv, QUESTION, ac.signal, (e, d) => { if (e === "status" && d.phase === "verifying") ac.abort(); });
    expect(await q(p, "SELECT 1 FROM messages WHERE conversation_id=$1 AND role='assistant'", [conv])).toHaveLength(0);
  });
  it("password confirmation on destructive account actions is rate limited", async () => {
    const p = await user(); const codes: string[] = [];
    for (let i = 0; i < 12; i++) await account.deleteAccount(p, "wrong password guess").catch((e) => codes.push(e.code));
    expect(codes).toContain("rate_limited");
  });
});
