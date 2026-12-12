/** Summaries, folders, chat scope and keyword-only ingestion against the real database and object storage. `queue_enqueue` is swallowed
 *  (a running worker must never pick up test jobs) and every model call is scripted. */
import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";

const hooks = vi.hoisted(() => ({ embedDown: false, summaryCalls: 0, reply: (system: string): string => {
  const [, id, body] = /\[(E\d+)\] \(p\.\d+\)\n([^\n]+)/.exec(system)!;
  return `- ${body} [${id}]`;
} }));
vi.mock("../src/db/index.js", async (orig) => {
  const m = await orig<typeof import("../src/db/index.js")>();
  const quiet = (tx: any) => new Proxy(tx, { get: (t, p) => p === "query" ? (sql: unknown, args: unknown) => String(sql).includes("queue_enqueue") ? Promise.resolve({ rows: [], rowCount: 0 }) : t.query(sql, args) : Reflect.get(t, p) });
  return { ...m, withTenantTx: (ws: string, fn: (tx: any) => Promise<unknown>) => m.withTenantTx(ws, (tx) => fn(quiet(tx))) };
});
vi.mock("../src/llm/index.js", async (orig) => {
  const m = await orig<typeof import("../src/llm/index.js")>();
  return { ...m,
    embed: async (t: string[], kind: "doc" | "query") => { if (hooks.embedDown) throw new m.LlmError("provider_quota_exhausted", "used up"); return m.embed(t, kind); },
    completeText: async (o: any) => { if (o.purpose === "summary") { hooks.summaryCalls++; return hooks.reply(o.system); } return m.completeText(o); } };
});

const { signup } = await import("../src/auth.js");
const { closePool, withTenantTx } = await import("../src/db/index.js");
const docs = await import("../src/documents.js");
const { processIngest, settleKeywordOnly, KEYWORD_ONLY_WARNING } = await import("../src/ingest.js");
const { createSummary, getSummary } = await import("../src/rag/summary.js");
const { retrieve } = await import("../src/rag/retrieve.js");
const { runChat } = await import("../src/rag/chat.js");
const { localEmbed } = await import("../src/llm/index.js");
const store = await import("../src/storage.js");
const pgvector = (await import("pgvector/pg")).default;
type P = import("../src/auth.js").Principal;

afterAll(async () => { await closePool(); });

async function user(): Promise<P> {
  const r = await signup(`sm${Date.now()}${randomBytes(4).toString("hex")}@example.com`, "a long test password");
  if (r === "exists") throw new Error("exists");
  return r.principal;
}
const q = (p: P, sql: string, args: unknown[] = []) => withTenantTx(p.workspaceId, async (tx) => (await tx.query(sql, args)).rows);
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
/** Upload and finalize, then run the ingest job here instead of through the queue. */
async function ingest(p: P, name: string, text: string, extra: Record<string, unknown> = {}) {
  const bytes = Buffer.from(text);
  const r: any = await docs.createUploadIntent(p, { filename: name, size: bytes.length, sha256: sha(bytes), mode: "new", ...extra });
  const [v] = await q(p, "SELECT staging_key FROM document_versions WHERE id=$1", [r.versionId]);
  await store.putBytes(v.staging_key, bytes, "text/plain");
  await docs.finalizeVersion(p, r.documentId, r.versionId);
  const [d] = await q(p, "SELECT generation FROM documents WHERE id=$1", [r.documentId]);
  expect(await processIngest({ id: "t", kind: "ingest", workspace_id: p.workspaceId, document_id: r.documentId, version_id: r.versionId, generation: d.generation, attempts: 1, max_attempts: 4 }, async () => {})).toBe("ok");
  return { doc: r.documentId as string, version: r.versionId as string };
}
const RENT = "The monthly rent for the apartment is 1,850 euros.";
const PUMP = "The replacement pump carries a two year warranty from the supplier.";
const folder = async (p: P, name: string) => (await q(p, "INSERT INTO collections(workspace_id,name) VALUES ($1,$2) RETURNING id", [p.workspaceId, name]))[0].id as string;

describe("summaries", () => {
  it("are made once, cached, private to the workspace, and gone with the version and the document", async () => {
    const p = await user(), other = await user(), d = await ingest(p, "lease.txt", RENT);
    expect(await getSummary(p, d.doc)).toEqual({ summary: null });
    const before = hooks.summaryCalls;
    const { summary } = await createSummary(p, d.doc);
    expect(summary).toMatchObject({ versionId: d.version, coverage: { partsRead: 1, partsTotal: 1 }, points: [{ text: RENT, pageStart: 1, pageEnd: 1 }] });
    expect(RENT).toContain(summary.points[0]!.excerpt);
    expect((await createSummary(p, d.doc)).summary.createdAt).toBe(summary.createdAt);
    expect(hooks.summaryCalls).toBe(before + 1);
    expect(await q(p, "SELECT 1 FROM usage_events WHERE kind='summary'")).toHaveLength(1);
    // another tenant: no route to it by id, and row security hides the row
    await expect(getSummary(other, d.doc)).rejects.toMatchObject({ status: 404 });
    await expect(createSummary(other, d.doc)).rejects.toMatchObject({ status: 404 });
    expect(await q(other, "SELECT 1 FROM document_summaries")).toHaveLength(0);
    // a newer version takes over: the old summary is never served again
    const bytes = Buffer.from(RENT.replace("1,850", "2,100"));
    const next: any = await docs.createUploadIntent(p, { filename: "lease.txt", size: bytes.length, sha256: sha(bytes), mode: "replace", targetDocumentId: d.doc });
    const [v] = await q(p, "SELECT staging_key FROM document_versions WHERE id=$1", [next.versionId]);
    await store.putBytes(v.staging_key, bytes, "text/plain");
    await docs.finalizeVersion(p, d.doc, next.versionId);
    expect(await getSummary(p, d.doc)).toEqual({ summary: null });
    await expect(createSummary(p, d.doc)).rejects.toMatchObject({ status: 409, code: "not_ready" });
    expect(await q(p, "SELECT 1 FROM document_summaries")).toHaveLength(0);
    const e = await ingest(p, "pump.txt", PUMP);
    await createSummary(p, e.doc);
    await docs.deleteDocument(p, e.doc);
    expect(await q(p, "SELECT 1 FROM document_summaries")).toHaveLength(0);
    await expect(getSummary(p, e.doc)).rejects.toMatchObject({ status: 404 });
  });
  it("cache nothing when no point survives", async () => {
    const p = await user(), d = await ingest(p, "lease.txt", RENT);
    const real = hooks.reply;
    hooks.reply = () => "- The monthly rent for the apartment is 9,999 euros. [E1]";
    expect((await createSummary(p, d.doc)).summary.points).toEqual([]);
    hooks.reply = real;
    expect(await getSummary(p, d.doc)).toEqual({ summary: null });
  });
});

describe("folders and chat scope", () => {
  it("an upload lands only in the caller's own folder, and scope never reaches anyone else's documents", async () => {
    const a = await user(), b = await user(), fa = await folder(a, "mine"), fb = await folder(b, "theirs");
    const bytes = Buffer.from(RENT);
    await expect(docs.createUploadIntent(a, { filename: "x.txt", size: bytes.length, sha256: sha(bytes), mode: "auto", collectionId: fb })).rejects.toMatchObject({ status: 404, code: "collection_not_found" });
    const mine = await ingest(a, "lease.txt", RENT, { collectionId: fa }), loose = await ingest(a, "pump.txt", PUMP);
    const theirs = await ingest(b, "secret.txt", "The secret rent figure of another tenant is 7,777 euros.", { collectionId: fb });
    const found = (p: P, scope: any) => withTenantTx(p.workspaceId, async (tx) => [...new Set((await retrieve(tx, "what is the rent", localEmbed("what is the rent"), scope, 10, "local-hash-v1")).evidence.map((e) => e.documentId))]);
    expect(await found(a, { type: "collection", id: fa })).toEqual([mine.doc]);
    expect((await found(a, { type: "all" })).sort()).toEqual([mine.doc, loose.doc].sort());
    expect(await found(a, { type: "collection", id: fb })).toEqual([]);
    expect(await found(a, { type: "documents", ids: [theirs.doc] })).toEqual([]);
    expect(await found(a, { type: "documents", ids: [theirs.doc, loose.doc] })).toEqual([loose.doc]);
    await docs.deleteDocument(a, mine.doc);
    expect(await found(a, { type: "collection", id: fa })).toEqual([]);
    expect(await found(a, { type: "documents", ids: [mine.doc] })).toEqual([]);
  });
});

describe("embeddings unavailable", () => {
  it("the upload still succeeds, is answerable by keywords, ranks beside embedded documents and is upgraded later", async () => {
    const p = await user(), embedded = await ingest(p, "pump.txt", PUMP);
    hooks.embedDown = true;
    const d = await ingest(p, "lease.txt", RENT);
    const [v] = await q(p, "SELECT status, diagnostics FROM document_versions WHERE id=$1", [d.version]);
    expect(v.status).toBe("ready_with_warnings");
    expect(v.diagnostics).toMatchObject({ keywordOnlyChunks: 1, warnings: [KEYWORD_ONLY_WARNING] });
    expect(await q(p, "SELECT 1 FROM document_chunks WHERE version_id=$1 AND embedding IS NULL AND embedding_model IS NULL", [d.version])).toHaveLength(1);
    // the question cannot be embedded either: chat still answers, from words
    const conv = (await q(p, "INSERT INTO conversations(workspace_id) VALUES ($1) RETURNING id", [p.workspaceId]))[0].id as string;
    const events: [string, any][] = [];
    await runChat(p, { conversationId: conv, question: "What is the monthly rent for the apartment?" }, (e, x) => events.push([e, x]), new AbortController().signal);
    expect(events.find(([e]) => e === "citations_verified")?.[1].text).toContain("1,850");
    // with the question embedded, the keyword-only document still comes first for its own words
    const snap = await withTenantTx(p.workspaceId, (tx) => retrieve(tx, "monthly rent apartment", localEmbed("monthly rent apartment"), { type: "all" }, 10, "local-hash-v1"));
    expect(snap).toMatchObject({ keywordOnly: 1, eligibleChunks: 2 });
    expect(snap.evidence[0]!.documentId).toBe(d.doc);
    // vectors of another model are never compared
    await q(p, "UPDATE document_chunks SET embedding_model='another-model' WHERE version_id=$1", [embedded.version]);
    const mixed = await withTenantTx(p.workspaceId, (tx) => retrieve(tx, "pump warranty", localEmbed("pump warranty"), { type: "all" }, 10, "local-hash-v1"));
    expect(mixed).toMatchObject({ keywordOnly: 2, bestSim: 0 });
    expect(mixed.evidence[0]!.documentId).toBe(embedded.doc);
    // what reindex does, then the warning clears
    await q(p, "UPDATE document_chunks SET embedding=$2, embedding_model='local-hash-v1' WHERE version_id=$1", [d.version, pgvector.toSql(localEmbed(RENT))]);
    expect(await settleKeywordOnly(p.workspaceId, "local-hash-v1")).toBe(1);
    expect((await q(p, "SELECT status FROM documents WHERE id=$1", [d.doc]))[0].status).toBe("ready");
    hooks.embedDown = false;
  });
});

describe("uploads through the newer parsers", () => {
  it("a malformed image fails that one document instead of the process; unknown text names are accepted and programs refused", async () => {
    const p = await user();
    const job = async (name: string, bytes: Buffer) => {
      const r: any = await docs.createUploadIntent(p, { filename: name, size: bytes.length, sha256: sha(bytes), mode: "new" });
      const [v] = await q(p, "SELECT staging_key FROM document_versions WHERE id=$1", [r.versionId]);
      await store.putBytes(v.staging_key, bytes, "application/octet-stream");
      await docs.finalizeVersion(p, r.documentId, r.versionId);
      const [d] = await q(p, "SELECT generation FROM documents WHERE id=$1", [r.documentId]);
      return processIngest({ id: "t", kind: "ingest", workspace_id: p.workspaceId, document_id: r.documentId, version_id: r.versionId, generation: d.generation, attempts: 1, max_attempts: 4 }, async () => {});
    };
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([0, 0, 0, 10, 0, 0, 0, 10, 8, 2, 0, 0, 0]), randomBytes(40)]);
    await expect(job("broken.png", broken)).rejects.toMatchObject({ code: "corrupt" });
    const { createCanvas } = await import("@napi-rs/canvas");
    await expect(job("fine.png", createCanvas(20, 20).toBuffer("image/png"))).rejects.toMatchObject({ code: "ocr_unavailable" });   // decoded, then needs OCR
    expect(await job("notes.conf", Buffer.from("retention period is ninety days for all records"))).toBe("ok");
    await expect(docs.createUploadIntent(p, { filename: "tool.exe", size: 3, sha256: "a".repeat(64), mode: "new" })).rejects.toMatchObject({ status: 415, code: "unsupported_type" });
  });
});
