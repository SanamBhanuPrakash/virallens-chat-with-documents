/** Summary and folder routes over real HTTP: auth, validation, tenant boundary and response shapes. Nothing here enqueues a job or
 *  calls a model. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
const { app } = await import("../src/app.js");
const { closePool } = await import("@virallens/core");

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
  expect((await call("POST", "/v1/auth/signup", { email: `sum${Date.now()}${Math.random().toString(36).slice(2, 7)}@example.com`, password: "a long test password" })).st).toBe(201);
  return call;
}

describe("folders and summaries over HTTP", () => {
  it("renames only the caller's folder and validates the name", async () => {
    const a = await account(), b = await account();
    const f = (await a("POST", "/v1/collections", { name: "Old" })).body;
    expect(await a("PATCH", `/v1/collections/${f.id}`, { name: "  New  " })).toEqual({ st: 200, body: { id: f.id, name: "New" } });
    expect((await b("PATCH", `/v1/collections/${f.id}`, { name: "Stolen" })).st).toBe(404);
    expect((await a("PATCH", `/v1/collections/${f.id}`, { name: "" })).st).toBe(400);
    expect((await a("GET", "/v1/collections")).body.collections).toEqual([{ id: f.id, name: "New", documents: 0 }]);
    const intent = { filename: "a.txt", size: 3, sha256: "a".repeat(64) };
    expect((await b("POST", "/v1/documents/upload-intent", { ...intent, collectionId: f.id })).body.error.code).toBe("collection_not_found");
    expect((await a("POST", "/v1/documents/upload-intent", { ...intent, collectionId: "nope" })).st).toBe(400);
  });
  it("summary routes need a session, a real id and a document of one's own", async () => {
    const a = await account(), id = "11111111-1111-4111-8111-111111111111";
    for (const method of ["GET", "POST"]) {
      expect((await fetch(`${base}/v1/documents/${id}/summary`, { method, headers: { "x-proxy-secret": process.env.PROXY_SECRET! } })).status).toBe(401);
      expect((await a(method, `/v1/documents/${id}/summary`)).st).toBe(404);
      expect((await a(method, "/v1/documents/nope/summary")).st).toBe(400);
    }
    expect((await a("POST", `/v1/documents/${id}/summary`, { refresh: "yes" })).st).toBe(400);
    expect((await a("GET", "/v1/usage")).body.summaries24h).toBe(0);
  });
});
