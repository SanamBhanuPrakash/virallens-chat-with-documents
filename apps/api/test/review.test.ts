import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
const { app } = await import("../src/app.js");
const { closePool, getPool, principalFromToken, withTenantTx } = await import("@virallens/core");

let server: Server, base = "";
beforeAll(() => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.close(); await closePool(); });

async function account() {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  let cookie = "";
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-proxy-secret": process.env.PROXY_SECRET!, "x-proxy-client-ip": ip, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie?.() ?? []; if (sc.length) cookie = sc.map((x) => x.split(";")[0]).join("; ");
    return { st: r.status, body: (await r.json().catch(() => null)) as any };
  };
  expect((await call("POST", "/v1/auth/signup", { email: `rv${Date.now()}${Math.random().toString(36).slice(2, 7)}@example.com`, password: "a long test password" })).st).toBe(201);
  const p = (await principalFromToken(cookie.split("=")[1]!))!;
  return { call, p };
}

describe("tenant boundary on references", () => {
  it("a document cannot be filed under another workspace's collection", async () => {
    const a = await account(), b = await account();
    const theirs = (await a.call("POST", "/v1/collections", { name: "A's private collection" })).body.id as string;
    const mine = (await withTenantTx(b.p.workspaceId, async (tx) => (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,status) VALUES ($1,'b.txt','b.txt','ready') RETURNING id", [b.p.workspaceId])).rows[0].id)) as string;
    expect((await b.call("PATCH", `/v1/documents/${mine}`, { collectionId: theirs })).st).toBe(404);
    expect((await b.call("POST", "/v1/documents/bulk-collection", { ids: [mine], collectionId: theirs })).body.updated).toBe(0);
    const filed = await withTenantTx(b.p.workspaceId, async (tx) => (await tx.query("SELECT collection_id FROM documents WHERE id=$1", [mine])).rows[0].collection_id);
    expect(filed).toBeNull();
    void getPool;
  });
});
