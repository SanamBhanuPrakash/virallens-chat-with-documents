import { afterAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { closePool, getPool, withTenantTx } from "../src/db/index.js";
import { signup, type Principal } from "../src/auth.js";
import { createUploadIntent, finalizeVersion, AppError } from "../src/documents.js";
import { processIngest, type Job } from "../src/ingest.js";
import * as store from "../src/storage.js";

afterAll(closePool);
const fx = (n: string) => readFileSync(new URL(`../../../fixtures/${n}`, import.meta.url));
async function user(): Promise<Principal> { const r = await signup(`conc${Date.now()}${Math.random().toString(36).slice(2, 7)}@example.com`, "a long test password"); if (r === "exists") throw new Error("exists"); return r.principal; }
async function upload(p: Principal, file: string, name: string, extra: object = {}) {
  const bytes = fx(file); const intent: any = await createUploadIntent(p, { filename: name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), mode: "new", ...extra });
  if (!intent.upload) return intent;
  const put = await fetch(intent.upload.url, { method: "PUT", headers: intent.upload.headers, body: bytes }); expect(put.ok).toBe(true);
  return intent as { documentId: string; versionId: string };
}
/** Seed a document whose current version is v1 (stored, immutable object present) without going through the queue. */
async function seedV1(p: Principal) {
  const ids = await withTenantTx(p.workspaceId, async (tx) => {
    const doc = (await tx.query("INSERT INTO documents(workspace_id, display_name, name_key, generation, status) VALUES ($1,'seed.pdf','seed.pdf',1,'processing') RETURNING id", [p.workspaceId])).rows[0].id as string;
    const ver = (await tx.query("SELECT gen_random_uuid() id")).rows[0].id as string; const key = store.objectKey(p.workspaceId, doc, ver);
    await tx.query("INSERT INTO document_versions(id,workspace_id,document_id,version_no,generation,status,staging_key,object_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,$3,1,1,'processing','s',$4,'seed.pdf','application/pdf',1,'x', now())", [ver, p.workspaceId, doc, key]);
    await tx.query("UPDATE documents SET current_version_id=$2 WHERE id=$1", [doc, ver]);
    return { doc, ver, key };
  });
  await store.putBytes(ids.key, fx("msa.pdf"), "application/pdf");
  return { ...ids, job: { id: "00000000-0000-4000-8000-000000000000", kind: "ingest", workspace_id: p.workspaceId, document_id: ids.doc, version_id: ids.ver, generation: 1, attempts: 1, max_attempts: 4 } as Job };
}
const count = (p: Principal, sql: string, args: unknown[]) => withTenantTx(p.workspaceId, async (tx) => Number((await tx.query(sql, args)).rows[0].n));

describe("generation fencing (stale workers can never publish)", () => {
  it("a slow v1 worker that finishes after v2 was accepted exits as stale and leaves v2 untouched", async () => {
    const p = await user(); const s = await seedV1(p); let cut = false;
    const v2 = (await withTenantTx(p.workspaceId, async (tx) => (await tx.query("SELECT gen_random_uuid() id")).rows[0].id)) as string;
    const result = await processIngest(s.job, async () => {      // called mid-extraction by the worker: the exact moment a cutover can overtake it
      if (cut) return; cut = true;
      await withTenantTx(p.workspaceId, async (tx) => {
        await tx.query("INSERT INTO document_versions(id,workspace_id,document_id,version_no,generation,status,staging_key,original_filename,expected_size,expected_sha256,intent_expires_at) VALUES ($1,$2,$3,2,2,'stored','s2','seed.pdf',1,'y', now())", [v2, p.workspaceId, s.doc]);
        await tx.query("UPDATE document_versions SET status='superseded' WHERE id=$1", [s.ver]);
        await tx.query("UPDATE documents SET current_version_id=$2, generation=2 WHERE id=$1", [s.doc, v2]);
      });
    });
    expect(result).toBe("stale");
    expect(await count(p, "SELECT count(*) n FROM document_chunks WHERE document_id=$1", [s.doc])).toBe(0);
    expect(await count(p, "SELECT count(*) n FROM document_pages WHERE version_id=$1", [s.ver])).toBe(0);
    const d = await withTenantTx(p.workspaceId, async (tx) => (await tx.query("SELECT current_version_id, generation, status FROM documents WHERE id=$1", [s.doc])).rows[0]);
    expect(d).toMatchObject({ current_version_id: v2, generation: 2, status: "processing" });          // v1 never flipped it to ready
  });
  it("a document deleted while ingesting is never published", async () => {
    const p = await user(); const s = await seedV1(p); let done = false;
    const result = await processIngest(s.job, async () => { if (done) return; done = true; await withTenantTx(p.workspaceId, (tx) => tx.query("UPDATE documents SET deleted_at=now(), status='deleting' WHERE id=$1", [s.doc])); });
    expect(result).toBe("stale"); expect(await count(p, "SELECT count(*) n FROM document_chunks WHERE document_id=$1", [s.doc])).toBe(0);
  });
  it("control: an un-overtaken worker publishes (so the tests above are meaningful)", async () => {
    const p = await user(); const s = await seedV1(p);
    expect(await processIngest(s.job, async () => {})).toBe("ok");
    expect(await count(p, "SELECT count(*) n FROM document_chunks WHERE version_id=$1", [s.ver])).toBeGreaterThan(0);
  });
});

describe("concurrent uploads of the same logical document", () => {
  it("two simultaneous replacements serialize: unique version numbers, the newer upload ends up current whichever finalizes first", async () => {
    const p = await user(); const first = await upload(p, "msa.pdf", "contract.pdf"); await finalizeVersion(p, first.documentId, first.versionId);
    const a = await upload(p, "msa_v2.pdf", "contract.pdf", { mode: "replace", targetDocumentId: first.documentId, expectedGeneration: 1 });
    const b = await upload(p, "report.pdf", "contract.pdf", { mode: "replace", targetDocumentId: first.documentId, expectedGeneration: 1 });
    const [older, newer] = await Promise.allSettled([finalizeVersion(p, first.documentId, a.versionId), finalizeVersion(p, first.documentId, b.versionId)]);
    expect(newer.status).toBe("fulfilled");
    const overtaken = older.status === "rejected";   // the newer one committed first, so the older upload is refused rather than applied on top
    if (older.status === "rejected") expect(older.reason).toMatchObject({ status: 409, code: "superseded_upload" });
    const rows = await withTenantTx(p.workspaceId, async (tx) => ({
      doc: (await tx.query("SELECT generation, current_version_id FROM documents WHERE id=$1", [first.documentId])).rows[0],
      vs: (await tx.query("SELECT id, version_no, status, generation FROM document_versions WHERE document_id=$1 ORDER BY version_no", [first.documentId])).rows }));
    const generation = overtaken ? 2 : 3;
    expect(rows.doc.generation).toBe(generation); expect(rows.vs.map((v: any) => v.version_no)).toEqual([1, 2, 3]);
    expect(rows.doc.current_version_id).toBe(b.versionId);
    const live = rows.vs.filter((v: any) => v.status === "stored"); expect(live).toHaveLength(1); expect(live[0].id).toBe(b.versionId); expect(live[0].generation).toBe(generation);
    expect(rows.vs.filter((v: any) => v.status === "superseded" || v.status === "rejected")).toHaveLength(2);
  });
  it("finalize is idempotent: a retry changes nothing", async () => {
    const p = await user(); const i = await upload(p, "msa.pdf", "idem.pdf");
    const r1 = await finalizeVersion(p, i.documentId, i.versionId); const r2 = await finalizeVersion(p, i.documentId, i.versionId);
    expect(r1.idempotent).toBe(false); expect(r2.idempotent).toBe(true);
    expect(await count(p, "SELECT generation n FROM documents WHERE id=$1", [i.documentId])).toBe(1);
  });
  it("two 'auto' uploads of the same new name: the second finalize is refused with the conflicting document, never silently duplicated", async () => {
    const p = await user(); const a = await upload(p, "msa.pdf", "same-name.pdf", { mode: "auto" }); const b = await upload(p, "msa_v2.pdf", "same-name.pdf", { mode: "auto" });
    await finalizeVersion(p, a.documentId, a.versionId);
    await expect(finalizeVersion(p, b.documentId, b.versionId)).rejects.toMatchObject({ status: 409, code: "name_conflict" });
    expect(await count(p, "SELECT count(*) n FROM documents WHERE deleted_at IS NULL AND current_version_id IS NOT NULL", [])).toBe(1);
  });
  it("a tampered upload is rejected at finalize (checksum) and never becomes current", async () => {
    const p = await user(); const good = fx("msa.pdf");
    const intent: any = await createUploadIntent(p, { filename: "t.pdf", size: good.length, sha256: createHash("sha256").update(good).digest("hex"), mode: "new" });
    const evil = Buffer.from(good); evil[evil.length - 10] ^= 0xff;                                  // same length, different bytes
    const put = await fetch(intent.upload.url, { method: "PUT", headers: intent.upload.headers, body: evil });
    if (put.ok) await expect(finalizeVersion(p, intent.documentId, intent.versionId)).rejects.toMatchObject({ code: "checksum_mismatch" });   // storage that ignores the signed checksum is still caught here
    else expect(put.status).toBeGreaterThanOrEqual(400);                                              // storage enforced the signed checksum itself
    expect(await count(p, "SELECT count(*) n FROM documents WHERE current_version_id IS NOT NULL", [])).toBe(0);
  });
});
void getPool; void AppError;
