/** Report persistence and redaction, retry, duplicate upload, rename and export against the real database and object storage.
 *  `queue_enqueue` is recorded and swallowed (a running worker must never pick up test jobs) and every model call is scripted. */
import { afterAll, describe, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";

const hooks = vi.hoisted(() => {
  // the judge only runs with a non-mock provider; blank keys make sure nothing could reach a real one
  Object.assign(process.env, { LLM_PROVIDER: "groq", GROQ_API_KEY: "", GEMINI_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", ANSWER_JUDGE: "true", AI_KILL_SWITCH: "false" });
  return { enqueued: [] as unknown[][], draft: (_system: string) => "", judgement: "" };
});
vi.mock("../src/db/index.js", async (orig) => {
  const m = await orig<typeof import("../src/db/index.js")>();
  const quiet = (tx: any) => new Proxy(tx, { get: (t, p) => p === "query" ? (sql: unknown, args: unknown[]) => {
    if (String(sql).includes("queue_enqueue")) { hooks.enqueued.push(args); return Promise.resolve({ rows: [], rowCount: 0 }); }
    return t.query(sql, args);
  } : Reflect.get(t, p) });
  return { ...m, withTenantTx: (ws: string, fn: (tx: any) => Promise<unknown>) => m.withTenantTx(ws, (tx) => fn(quiet(tx))) };
});
vi.mock("../src/llm/index.js", async (orig) => {
  const m = await orig<typeof import("../src/llm/index.js")>();
  return { ...m, streamText: async function* (o: { system: string }) { yield hooks.draft(o.system); }, completeText: async () => hooks.judgement, ocrPage: async () => { throw new Error("no OCR in tests"); } };
});

const { signup, rateHit } = await import("../src/auth.js");
const { closePool, getPool, withTenantTx } = await import("../src/db/index.js");
const docs = await import("../src/documents.js");
const conversations = await import("../src/conversations.js");
const { markFailed } = await import("../src/ingest.js");
const { runChat } = await import("../src/rag/chat.js");
const store = await import("../src/storage.js");
const { localEmbed } = await import("../src/llm/index.js");
const { config } = await import("../src/config.js");
const pgvector = (await import("pgvector/pg")).default;
type P = import("../src/auth.js").Principal;

afterAll(async () => { await closePool(); });

async function user(): Promise<P> {
  const r = await signup(`ft${Date.now()}${randomBytes(4).toString("hex")}@example.com`, "a long test password");
  if (r === "exists") throw new Error("exists");
  return r.principal;
}
const q = (p: P, sql: string, args: unknown[] = []) => withTenantTx(p.workspaceId, async (tx) => (await tx.query(sql, args)).rows);
/** A ready, searchable document inserted directly (no worker involved). */
async function readyDoc(p: P, name: string, content: string) {
  return withTenantTx(p.workspaceId, async (tx) => {
    const doc = (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,generation,status) VALUES ($1,$2,lower($2),1,'ready') RETURNING id", [p.workspaceId, name])).rows[0].id as string;
    const version = (await tx.query("INSERT INTO document_versions(workspace_id,document_id,version_no,generation,status,staging_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,1,1,'ready','s','f.txt','text/plain',1,'x',now()) RETURNING id", [p.workspaceId, doc])).rows[0].id as string;
    await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [doc, version]);
    await tx.query("INSERT INTO document_chunks(workspace_id,document_id,version_id,ord,kind,page_start,page_end,content,embedding,embedding_model) VALUES ($1,$2,$3,0,'text',1,1,$4,$5,'local-hash-v1')", [p.workspaceId, doc, version, content, pgvector.toSql(localEmbed(content))]);
    return { doc, version };
  });
}
const conversation = async (p: P) => (await q(p, "INSERT INTO conversations(workspace_id) VALUES ($1) RETURNING id", [p.workspaceId]))[0].id as string;
async function ask(p: P, conv: string, question: string) {
  const events: [string, any][] = [];
  await runChat(p, { conversationId: conv, question }, (e, d) => events.push([e, d]), new AbortController().signal);
  return (name: string) => events.find(([e]) => e === name)?.[1];
}
const stored = async (p: P, conv: string) => (await q(p, "SELECT report, followups, outcome, content FROM messages WHERE conversation_id=$1 AND role='assistant'", [conv]))[0];
const eidOf = (system: string, needle: string) => [...system.matchAll(/\[(E\d+)\] \([^\n]*\n([^\n]*)/g)].find((m) => m[2]!.includes(needle))![1]!;

const NOTICE = "The termination notice period in the agreement is thirty days.";
const REVENUE = "Quarterly revenue was 10.9 in the first quarter and 11.6 in the second quarter.";
const QUESTION = "How long is the termination notice period in the agreement?";
const supportedDraft = (system: string) => {
  const e = eidOf(system, "termination");
  return `<<STATUS:supported>>\n${NOTICE} [${e}]\nQuarterly revenue for the first and second quarter was {{sum: 10.9 | 11.6}} together. [${e}]\nLeaving early carries a penalty of nine hundred dollars.`;
};
async function answered(docName = "agreement.txt") {
  const p = await user(), d = await readyDoc(p, docName, `${NOTICE} ${REVENUE}`), conv = await conversation(p);
  hooks.draft = supportedDraft;
  hooks.judgement = JSON.stringify({ supported: [true, true], answers: "yes", followups: ["Who may end the agreement early?", "Is the fee 5000 dollars?", "See http://evil.example for more?", QUESTION] });
  const event = await ask(p, conv, QUESTION);
  return { p, d, conv, event };
}

describe("verification report and follow-ups", () => {
  it("are streamed with the verified answer and stored exactly as streamed", async () => {
    const { p, conv, event } = await answered();
    const final = event("citations_verified");
    expect(final.report).toEqual({
      checkedBy: "rules+model", documentsSearched: 1, passagesConsidered: 1,
      kept: [NOTICE, "Quarterly revenue for the first and second quarter was 22.5 (10.9 + 11.6) together."],
      removed: [{ reason: "A statement did not point to any source." }],
      calculations: [{ op: "sum", operands: [10.9, 11.6], result: 22.5 }],
      elapsedMs: expect.any(Number),
    });
    expect(final.followups).toEqual(["Who may end the agreement early?"]);
    expect(JSON.stringify(final.report)).not.toMatch(/penalty|nine hundred/i);
    const row = await stored(p, conv);
    expect(row.report).toEqual(final.report);
    expect(row.followups).toEqual(final.followups);
  });
  it("say 'rules' and offer nothing when the model check returns garbage", async () => {
    const p = await user(); await readyDoc(p, "agreement.txt", `${NOTICE} ${REVENUE}`); const conv = await conversation(p);
    hooks.draft = supportedDraft; hooks.judgement = "I cannot help with that.";
    const final = (await ask(p, conv, QUESTION))("citations_verified");
    expect(final.report.checkedBy).toBe("rules");
    expect(final.followups).toEqual([]);
  });
  it("drop a rejected claim's calculation, and offer no follow-ups built from a document the answer does not cite", async () => {
    const p = await user(), conv = await conversation(p);
    await readyDoc(p, "notice.txt", NOTICE); await readyDoc(p, "revenue.txt", REVENUE);
    hooks.draft = (s) => `<<STATUS:supported>>\n${NOTICE} [${eidOf(s, "termination")}]\nQuarterly revenue in the first and second quarter totalled {{sum: 10.9 | 11.6}}. [${eidOf(s, "revenue")}]`;
    hooks.judgement = JSON.stringify({ supported: [true, false], answers: "yes", followups: ["Who may end the agreement early?"] });
    const final = (await ask(p, conv, "What is the termination notice period and the quarterly revenue?"))("citations_verified");
    expect(final.report.documentsSearched).toBe(2);
    expect(final.report.kept).toEqual([NOTICE]);
    expect(final.report.removed).toEqual([{ reason: "A cited passage did not actually support the statement." }]);
    expect(final.report.calculations).toEqual([]);
    expect(JSON.stringify(final.report)).not.toMatch(/revenue|22\.5|10\.9/);
    expect(final.followups).toEqual([]);
  });
  it("record why an answer was withheld without quoting the draft", async () => {
    const p = await user(); await readyDoc(p, "agreement.txt", NOTICE); const conv = await conversation(p);
    hooks.draft = (s) => `<<STATUS:supported>>\n${NOTICE} [${eidOf(s, "termination")}]`;
    hooks.judgement = JSON.stringify({ supported: [false], answers: "no", followups: ["Who may end the agreement early?"] });
    const revoked = (await ask(p, conv, QUESTION))("revoked");
    expect(revoked.report).toMatchObject({ checkedBy: "rules+model", kept: [], calculations: [], removed: [{ reason: "A cited passage did not actually support the statement." }] });
    const row = await stored(p, conv);
    expect(row).toMatchObject({ report: revoked.report, followups: [], outcome: "revoked" });
  });
  it("are present, with nothing kept, on an abstention", async () => {
    const p = await user(); const conv = await conversation(p);
    const abstained = (await ask(p, conv, QUESTION))("abstained");
    expect(abstained.report).toEqual({ checkedBy: "rules", documentsSearched: 0, passagesConsidered: 0, kept: [], removed: [], calculations: [], elapsedMs: expect.any(Number) });
    expect((await stored(p, conv)).report).toEqual(abstained.report);
  });
  it("are erased together with the answer when a cited document is deleted", async () => {
    const { p, d, conv } = await answered();
    await docs.deleteDocument(p, d.doc);
    expect(await stored(p, conv)).toMatchObject({ report: null, followups: [], outcome: "revoked" });
  });
});

describe("rename and export", () => {
  it("works on the owner's conversation only, and stops quoting a document once it is deleted", async () => {
    const name = "=cmd [x](http://evil.example).txt";
    const { p, d, conv } = await answered(name), stranger = await user();
    await expect(conversations.renameConversation(stranger, conv, "stolen")).rejects.toMatchObject({ status: 404 });
    await expect(conversations.exportConversation(stranger, conv)).rejects.toMatchObject({ status: 404 });
    expect(await conversations.renameConversation(p, conv, "Notice: Q3/2026")).toEqual({ id: conv, title: "Notice: Q3/2026" });

    const out = await conversations.exportConversation(p, conv);
    expect(out.filename).toBe("Notice-Q3-2026.md");
    expect(out.markdown).toContain(QUESTION);
    expect(out.markdown).toContain("**Outcome:** Partly supported");
    expect(out.markdown).toContain(`\`'${name}\`, version 1, page 1`);
    expect(out.markdown).toContain(`> \`${NOTICE} ${REVENUE}\``);

    await docs.deleteDocument(p, d.doc);
    const after = (await conversations.exportConversation(p, conv)).markdown;
    expect(after).toContain("**Outcome:** Removed");
    expect(after).not.toMatch(/thirty days|evil\.example|10\.9/);
  });
});

/** A current version whose processing failed. */
async function failedDoc(p: P) {
  const d = await readyDoc(p, `f${randomBytes(3).toString("hex")}.txt`, NOTICE);
  await q(p, "UPDATE document_versions SET status='failed', object_key='k', error_code='retries_exhausted', error_message='m', diagnostics='{\"progress\":{\"done\":1}}' WHERE id=$1", [d.version]);
  await q(p, "UPDATE documents SET status='failed' WHERE id=$1", [d.doc]);
  return d;
}
const state = async (p: P, d: { doc: string; version: string }) => (await q(p, "SELECT d.status, d.generation, v.status AS vstatus, v.generation AS vgen, v.error_code, v.diagnostics FROM documents d JOIN document_versions v ON v.id=$2 WHERE d.id=$1", [d.doc, d.version]))[0];
const jobsFor = (doc: string) => hooks.enqueued.filter((a) => a[1] === doc);

describe("retrying failed processing", () => {
  it("queues the same version under a new generation that a leftover job cannot fail", async () => {
    const p = await user(), d = await failedDoc(p);
    expect(await docs.retryDocument(p, d.doc)).toEqual({ status: "queued" });
    expect(await state(p, d)).toEqual({ status: "processing", generation: 2, vstatus: "stored", vgen: 2, error_code: null, diagnostics: {} });
    expect(jobsFor(d.doc)).toEqual([[p.workspaceId, d.doc, d.version, 2]]);
    const job = { id: "x", kind: "ingest" as const, workspace_id: p.workspaceId, document_id: d.doc, version_id: d.version, attempts: 1, max_attempts: 4 };
    await markFailed({ ...job, generation: 1 }, "old", "from the earlier attempt");
    expect(await state(p, d)).toMatchObject({ status: "processing", vstatus: "stored" });
    await markFailed({ ...job, generation: 2 }, "new", "from this attempt");
    expect(await state(p, d)).toMatchObject({ status: "failed", vstatus: "failed" });
  });
  it("refuses anything that has not failed, is deleted, or belongs to someone else", async () => {
    const p = await user(), ok = await readyDoc(p, "ok.txt", NOTICE), failed = await failedDoc(p), stranger = await user();
    await expect(docs.retryDocument(p, ok.doc)).rejects.toMatchObject({ status: 409, code: "not_failed" });
    await expect(docs.retryDocument(stranger, failed.doc)).rejects.toMatchObject({ status: 404 });
    await docs.deleteDocument(p, failed.doc);
    await expect(docs.retryDocument(p, failed.doc)).rejects.toMatchObject({ status: 404 });
  });
  it("enqueues once when two retries race", async () => {
    const p = await user(), d = await failedDoc(p);
    const results = await Promise.allSettled([docs.retryDocument(p, d.doc), docs.retryDocument(p, d.doc)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(jobsFor(d.doc)).toHaveLength(1);
    expect((await state(p, d)).generation).toBe(2);
  });
  it("respects the daily upload allowance", async () => {
    const p = await user(), d = await failedDoc(p);
    for (let i = 0; i < config().DAILY_UPLOAD_LIMIT; i++) await rateHit(`upload:${p.userId}`, 86400);
    await expect(docs.retryDocument(p, d.doc)).rejects.toMatchObject({ status: 429, code: "daily_upload_limit" });
    expect(await state(p, d)).toMatchObject({ status: "failed", generation: 1 });
    expect(jobsFor(d.doc)).toHaveLength(0);
  });
  it("is rate limited", async () => {
    const p = await user(), ok = await readyDoc(p, "r.txt", NOTICE); const codes: string[] = [];
    for (let i = 0; i < 12; i++) await docs.retryDocument(p, ok.doc).catch((e) => codes.push(e.code));   // 12 calls: at least 6 fall in one window
    expect(codes).toContain("rate_limited");
  });
});

describe("uploading a file that is already there", () => {
  const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const intent = (p: P, name: string, content: Buffer, extra: object = {}) => docs.createUploadIntent(p, { filename: name, size: content.length, sha256: sha(content), mode: "auto", ...extra }) as Promise<any>;
  async function upload(p: P, name: string, content: Buffer, extra: object = {}) {
    const r = await intent(p, name, content, extra);
    const [v] = await q(p, "SELECT staging_key FROM document_versions WHERE id=$1", [r.versionId]);
    await store.putBytes(v.staging_key, content, "text/plain");
    await docs.finalizeVersion(p, r.documentId, r.versionId);
    return r.documentId as string;
  }
  it("names the existing document instead of issuing an upload URL, only for current documents of this workspace", async () => {
    const p = await user(), stranger = await user(), first = Buffer.from("the first content"), second = Buffer.from("the second content");
    const id = await upload(p, "a.txt", first);
    const before = (await q(p, "SELECT count(*)::int n FROM documents"))[0].n;
    expect(await intent(p, "copy of a.txt", first)).toEqual({ duplicate: { documentId: id, name: "a.txt" } });
    expect(await intent(p, "a.txt", first)).toEqual({ duplicate: { documentId: id, name: "a.txt" } });   // wins over the same-name question
    expect((await q(p, "SELECT count(*)::int n FROM documents"))[0].n).toBe(before);

    expect(await intent(p, "b.txt", first, { mode: "new" })).toHaveProperty("upload");   // an explicit separate copy is allowed
    expect(await intent(stranger, "a.txt", first)).toHaveProperty("upload");
    await upload(p, "a.txt", second, { mode: "replace", targetDocumentId: id });
    expect(await intent(p, "old.txt", first)).toHaveProperty("upload");                  // only the CURRENT version counts
    expect(await intent(p, "new.txt", second)).toHaveProperty("duplicate");
    await docs.deleteDocument(p, id);
    expect(await intent(p, "new.txt", second)).toHaveProperty("upload");
    void getPool;
  });
});
