import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { closePool, getPool, withTenantTx } from "../src/db/index.js";
import { signup } from "../src/auth.js";

const owner = () => new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
async function mkWorkspace() { const r = await signup(`rls${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.com`, "a long test password"); if (r === "exists") throw new Error("exists"); return r.principal.workspaceId; }
afterAll(closePool);

describe("tenant isolation (real Postgres, real app role)", () => {
  it("app role is not superuser, not BYPASSRLS and does not own tables", async () => {
    const r = await getPool().query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    expect(r.rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
    const o = await getPool().query("SELECT count(*)::int n FROM pg_tables WHERE schemaname='public' AND tableowner = current_user");
    expect(o.rows[0].n).toBe(0);
  });
  it("every tenant table has ENABLE + FORCE row level security", async () => {
    const c = owner(); await c.connect();
    const r = await c.query("SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = ANY($1) AND relkind='r'",
      [["documents", "document_versions", "document_pages", "document_tables", "document_chunks", "conversations", "messages", "message_citations", "collections", "answer_feedback", "usage_events", "audit_events"]]);
    await c.end();
    expect(r.rowCount).toBe(12); for (const row of r.rows) expect(row, row.relname).toMatchObject({ relrowsecurity: true, relforcerowsecurity: true });
  });
  it("workspace B cannot read, update, delete or insert into workspace A", async () => {
    const a = await mkWorkspace(), b = await mkWorkspace();
    const id = await withTenantTx(a, async (tx) => (await tx.query("INSERT INTO collections(workspace_id,name) VALUES ($1,'secret') RETURNING id", [a])).rows[0].id);
    await withTenantTx(b, async (tx) => {
      expect((await tx.query("SELECT * FROM collections WHERE id=$1", [id])).rowCount).toBe(0);
      expect((await tx.query("UPDATE collections SET name='pwn' WHERE id=$1", [id])).rowCount).toBe(0);
      expect((await tx.query("DELETE FROM collections WHERE id=$1", [id])).rowCount).toBe(0);
    });
    await expect(withTenantTx(b, (tx) => tx.query("INSERT INTO collections(workspace_id,name) VALUES ($1,'forged')", [a]))).rejects.toThrow(/row-level security/);
    expect(await withTenantTx(a, async (tx) => (await tx.query("SELECT name FROM collections WHERE id=$1", [id])).rows[0].name)).toBe("secret");
  });
  it("no tenant context means no rows; context never leaks across pooled connections", async () => {
    const a = await mkWorkspace();
    await withTenantTx(a, (tx) => tx.query("INSERT INTO collections(workspace_id,name) VALUES ($1,'x')", [a]));
    for (let i = 0; i < 12; i++) expect((await getPool().query("SELECT count(*)::int n FROM collections")).rows[0].n).toBe(0); // bare pool query: GUC is gone
    const guc = await getPool().query("SELECT current_setting('app.current_workspace_id', true) v"); expect(guc.rows[0].v ?? "").toBe("");
  });
  it("app role cannot touch the queue table directly", async () => {
    await expect(getPool().query("SELECT * FROM ingestion_jobs")).rejects.toThrow(/permission denied/);
    await expect(getPool().query("INSERT INTO ingestion_jobs(kind,workspace_id,document_id) VALUES ('ingest', gen_random_uuid(), gen_random_uuid())")).rejects.toThrow(/permission denied/);
  });
});

describe("durable queue", () => {
  const enqueue = async () => { const w = await mkWorkspace(); const d = (await getPool().query("SELECT gen_random_uuid() id")).rows[0].id; return (await getPool().query("SELECT queue_enqueue('ingest',$1,$2,NULL,1) id", [w, d])).rows[0].id as string; };
  const claim = async (w: string) => (await getPool().query("SELECT * FROM queue_claim($1, 60)", [w])).rows[0];
  const drain = async () => { for (;;) { const j = await claim("drain"); if (!j) return; await getPool().query("SELECT queue_complete($1,'drain')", [j.id]); } };

  it("claims exactly once under concurrency (SKIP LOCKED)", async () => {
    await drain(); const id = await enqueue();
    const got = (await Promise.all(Array.from({ length: 8 }, (_, i) => claim(`w${i}`)))).filter(Boolean);
    expect(got.map((g) => g.id)).toEqual([id]);
  });
  it("recovers a stale lease from a killed worker and counts the attempt", async () => {
    await drain(); const id = await enqueue(); const first = await claim("dead-worker"); expect(first.attempts).toBe(1);
    const c = owner(); await c.connect(); await c.query("UPDATE ingestion_jobs SET lease_expires_at = now() - interval '1 second' WHERE id=$1", [id]); await c.end();
    const again = await claim("live-worker"); expect(again).toMatchObject({ id, attempts: 2 });
    expect((await getPool().query("SELECT queue_heartbeat($1,'dead-worker',60) ok", [id])).rows[0].ok).toBe(false); // the dead worker lost its lease
  });
  it("backs off with retry, then dead-letters when attempts are exhausted; permanent errors fail at once", async () => {
    await drain(); const id = await enqueue(); const c = owner(); await c.connect();
    for (let n = 1; n <= 4; n++) {
      const j = await claim("w"); expect(j.attempts).toBe(n);
      const r = (await getPool().query("SELECT queue_fail($1,'w','boom',false) r", [id])).rows[0].r; expect(r).toBe(n < 4 ? "retry" : "dead");
      if (n < 4) { const row = (await c.query("SELECT run_after > now() AS delayed FROM ingestion_jobs WHERE id=$1", [id])).rows[0]; expect(row.delayed).toBe(true); await c.query("UPDATE ingestion_jobs SET run_after = now() WHERE id=$1", [id]); }
    }
    expect((await c.query("SELECT status FROM ingestion_jobs WHERE id=$1", [id])).rows[0].status).toBe("dead");
    const p = await enqueue(); await claim("w"); await getPool().query("SELECT queue_fail($1,'w','bad file',true)", [p]);
    expect((await c.query("SELECT status FROM ingestion_jobs WHERE id=$1", [p])).rows[0].status).toBe("failed"); await c.end();
  });
  it("claim returns identifiers only, never document content", async () => {
    await drain(); await enqueue(); const j = await claim("w");
    expect(Object.keys(j).sort()).toEqual(["attempts", "document_id", "generation", "id", "kind", "max_attempts", "version_id", "workspace_id"]);
  });
});
