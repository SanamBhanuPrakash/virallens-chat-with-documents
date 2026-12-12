/** Stuck jobs, library polling, the thumbnail cache and report timing. Real database and object storage, but nothing reaches the shared
 *  job queue: the queue functions are stubbed, and the one test that runs the real SQL does so in a transaction it rolls back. */
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import pg from "pg";

const queue = vi.hoisted(() => ({ dead: [] as any[], calls: [] as string[], failEnqueue: false, gets: [] as string[] }));
vi.mock("../src/db/index.js", async (orig) => {
  const m = await orig<typeof import("../src/db/index.js")>();
  const quiet = (tx: any) => new Proxy(tx, { get: (t, p) => p === "query" ? (sql: unknown, args: unknown) => String(sql).includes("queue_enqueue") ? Promise.resolve({ rows: [], rowCount: 0 }) : t.query(sql, args) : Reflect.get(t, p) });
  const query = async (sql: string, args?: unknown[]) => {
    const fn = /queue_(unsettled|settle|enqueue|fail)/.exec(sql)?.[1];
    if (!fn) return m.getPool().query(sql, args);
    queue.calls.push(fn);
    if (fn === "enqueue" && queue.failEnqueue) throw new Error("connection reset");
    return { rows: fn === "unsettled" ? queue.dead : [] };
  };
  return { ...m, getPool: () => ({ query }), withTenantTx: (ws: string, fn: (tx: any) => Promise<unknown>) => m.withTenantTx(ws, (tx) => fn(quiet(tx))) };
});
vi.mock("../src/storage.js", async (orig) => {
  const m = await orig<typeof import("../src/storage.js")>();
  return { ...m, getBytes: (k: string, r?: string) => { queue.gets.push(k); return m.getBytes(k, r); } };
});

process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");
const { signup } = await import("../src/auth.js");
const { closePool, withTenantTx } = await import("../src/db/index.js");
const docs = await import("../src/documents.js");
const { settleDeadJobs, runJob } = await import("../src/ingest.js");
const { runChat } = await import("../src/rag/chat.js");
const { ThumbCache, thumbCache } = await import("../src/thumbs.js");
const store = await import("../src/storage.js");
const crypto = await import("../src/crypto.js");
const { localEmbed } = await import("../src/llm/index.js");
const pgvector = (await import("pgvector/pg")).default;
type P = import("../src/auth.js").Principal;

afterAll(async () => { await closePool(); });

async function user(): Promise<P> {
  const r = await signup(`rel${Date.now()}${randomBytes(4).toString("hex")}@example.com`, "a long test password");
  if (r === "exists") throw new Error("exists");
  return r.principal;
}
const q = (p: P, sql: string, args: unknown[] = []) => withTenantTx(p.workspaceId, async (tx) => (await tx.query(sql, args)).rows);
async function doc(p: P, status: "ready" | "processing", extra: { thumb?: boolean } = {}) {
  return withTenantTx(p.workspaceId, async (tx) => {
    const id = (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,generation,status) VALUES ($1,'f.txt','f.txt',1,$2) RETURNING id", [p.workspaceId, status])).rows[0].id as string;
    const vid = (await tx.query("SELECT gen_random_uuid() id")).rows[0].id as string;
    const key = store.objectKey(p.workspaceId, id, vid), dek = crypto.newDek(), w = crypto.wrapDek(dek);
    if (extra.thumb) await store.putBytes(`${key}.thumb.png`, crypto.sealObject(dek, `${key}.thumb.png`, Buffer.from("png")), "application/octet-stream");
    const diagnostics = status === "processing" ? { progress: { stage: "reading", done: 2, total: 9 } } : extra.thumb ? { thumb: true } : {};
    await tx.query("INSERT INTO document_versions(id,workspace_id,document_id,version_no,generation,status,staging_key,object_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at,wrapped_key,key_version,diagnostics) VALUES ($1,$2,$3,1,1,$4,'s',$5,'f.txt','text/plain',1,'x',now(),$6,$7,$8)",
      [vid, p.workspaceId, id, status, key, w.wrapped, w.keyVersion, JSON.stringify(diagnostics)]);
    await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [id, vid]);
    return { id, vid };
  });
}
const job = (p: P, d: { id: string; vid: string }, kind: "ingest" | "purge" = "ingest") => ({ id: "00000000-0000-0000-0000-000000000001", kind, workspace_id: p.workspaceId, document_id: d.id, version_id: kind === "ingest" ? d.vid : null, generation: 1, attempts: 4, max_attempts: 4 });
const reset = (dead: any[] = []) => { queue.dead = dead; queue.calls = []; queue.failEnqueue = false; };

describe("a job that dies with its lease does not strand the document", () => {
  it("the version is marked failed, progress is no longer reported, and Retry works", async () => {
    const p = await user(), d = await doc(p, "processing");
    expect((await docs.getDocument(p, d.id)).progress).toEqual({ stage: "reading", done: 2, total: 9 });
    expect((await docs.listDocuments(p))[0]!.progress).toEqual({ stage: "reading", done: 2, total: 9 });
    await expect(docs.retryDocument(p, d.id)).rejects.toMatchObject({ code: "not_failed" });
    reset([job(p, d)]);
    expect(await settleDeadJobs()).toBe(1);
    expect(queue.calls).toContain("settle");
    const after = await docs.getDocument(p, d.id);
    expect(after).toMatchObject({ status: "failed", progress: null });
    expect(after.versions[0]).toMatchObject({ status: "failed", error_code: "retries_exhausted", encrypted: true, tables_count: 0 });
    expect(await docs.retryDocument(p, d.id)).toEqual({ status: "queued" });
  });
  it("a deletion that died the same way is queued again, and stays flagged until it is", async () => {
    const p = await user(), d = await doc(p, "ready");
    reset([job(p, d, "purge")]); queue.failEnqueue = true;
    expect(await settleDeadJobs()).toBe(0);
    expect(queue.calls).not.toContain("settle");
    reset([job(p, d, "purge")]);
    expect(await settleDeadJobs()).toBe(1);
    expect(queue.calls).toEqual(["unsettled", "enqueue", "settle"]);
  });
  it("if the failure cannot be recorded, the queue does not give the job up", async () => {
    const p = await user(), d = await doc(p, "processing");
    reset();   // an unusable workspace id makes every tenant write fail, as a database outage would
    await expect(runJob({ ...job(p, d), workspace_id: "w" }, "w1")).rejects.toThrow();
    expect(queue.calls).not.toContain("fail");
  });
  it("the queue flags a job it dead-letters for an expired lease, until it is settled (real SQL, rolled back)", async () => {
    const c = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_OWNER_URL });
    await c.connect();
    try {
      await c.query("BEGIN");
      const id = (await c.query("INSERT INTO ingestion_jobs(kind,workspace_id,document_id,status,attempts,max_attempts,lease_expires_at,created_at) VALUES ('ingest',gen_random_uuid(),gen_random_uuid(),'running',4,4,now() - interval '1 minute','2000-01-01') RETURNING id")).rows[0].id;
      await c.query("SELECT queue_claim('test',1)");
      const flagged = async () => (await c.query("SELECT 1 FROM queue_unsettled() WHERE id=$1", [id])).rowCount;
      expect(await flagged()).toBe(1);
      await c.query("SELECT queue_settle($1)", [id]);
      expect(await flagged()).toBe(0);
    } finally { await c.query("ROLLBACK"); await c.end(); }
  });
});

describe("polling the library", () => {
  it("decrypts a thumbnail once, answers an unchanged library without storage, and forgets on delete", async () => {
    const p = await user(), d = await doc(p, "ready", { thumb: true });
    queue.gets = [];
    const first = await docs.listDocumentsTagged(p);
    expect(first.documents![0]!.thumb_url).toBe(`data:image/png;base64,${Buffer.from("png").toString("base64")}`);
    expect((await docs.listDocumentsTagged(p)).documents![0]!.thumb_url).toBe(first.documents![0]!.thumb_url);
    expect(await docs.listDocumentsTagged(p, first.etag!)).toEqual({ etag: first.etag, documents: null });
    expect(queue.gets).toHaveLength(1);
    // another account presenting the same validator gets its own library, not "unchanged"
    expect((await docs.listDocumentsTagged(await user(), first.etag!)).documents).toEqual([]);
    await docs.deleteDocument(p, d.id);
    expect(thumbCache.has(d.vid)).toBe(false);
    expect((await docs.listDocumentsTagged(p, first.etag!)).documents).toEqual([]);
  });
  it("the cache is bounded in bytes, and keeps nothing that was loading while something was deleted", async () => {
    const c = new ThumbCache(10);
    await c.fetch("w", "d1", "v1", async () => "123456");
    await c.fetch("w", "d2", "v2", async () => "123456");
    expect([c.has("v1"), c.has("v2"), c.bytes]).toEqual([false, true, 6]);
    expect(await c.fetch("w", "d3", "v3", async () => { c.dropDocument("d3"); return "abc"; })).toBe("abc");
    expect(c.has("v3")).toBe(false);
    c.prune("w", new Set());
    expect(c.bytes).toBe(0);
  });
});

describe("the report says how long the answer took", () => {
  it("elapsedMs is sent with the answer and saved with it", async () => {
    const p = await user(), d = await doc(p, "ready");
    const text = "The termination notice period in the agreement is thirty days.";
    await q(p, "INSERT INTO document_chunks(workspace_id,document_id,version_id,ord,kind,page_start,page_end,content,embedding,embedding_model) VALUES ($1,$2,$3,0,'text',1,1,$4,$5,'local-hash-v1')", [p.workspaceId, d.id, d.vid, text, pgvector.toSql(localEmbed(text))]);
    const conv = (await q(p, "INSERT INTO conversations(workspace_id) VALUES ($1) RETURNING id", [p.workspaceId]))[0].id;
    let sent: any;
    await runChat(p, { conversationId: conv, question: "How long is the termination notice period in the agreement?" }, (e, data: any) => { if (e === "citations_verified") sent = data.report; }, new AbortController().signal);
    expect(sent.elapsedMs).toBeGreaterThan(0);
    const [saved] = await q(p, "SELECT report FROM messages WHERE conversation_id=$1 AND role='assistant'", [conv]);
    expect(saved.report.elapsedMs).toBe(sent.elapsedMs);
  });
});
