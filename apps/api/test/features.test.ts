/** The new routes over real HTTP: auth, proxy secret, validation, tenant boundary and response shapes. Nothing here enqueues a job or
 *  calls a model. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
const { app } = await import("../src/app.js");
const { closePool, principalFromToken, withTenantTx } = await import("@virallens/core");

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
  expect((await call("POST", "/v1/auth/signup", { email: `ft${Date.now()}${Math.random().toString(36).slice(2, 7)}@example.com`, password: "a long test password" })).st).toBe(201);
  const p = (await principalFromToken(cookie.split("=")[1]!))!;
  return { call, p };
}
type Account = Awaited<ReturnType<typeof account>>;
const report = { checkedBy: "rules", documentsSearched: 1, passagesConsidered: 1, kept: ["A."], removed: [], calculations: [] };
async function seed(a: Account) {
  return withTenantTx(a.p.workspaceId, async (tx) => {
    const conv = (await tx.query("INSERT INTO conversations(workspace_id,title) VALUES ($1,'Before') RETURNING id", [a.p.workspaceId])).rows[0].id as string;
    await tx.query("INSERT INTO messages(workspace_id,conversation_id,role,content) VALUES ($1,$2,'user','Why?')", [a.p.workspaceId, conv]);
    await tx.query("INSERT INTO messages(workspace_id,conversation_id,role,content,outcome,report,followups,created_at) VALUES ($1,$2,'assistant','Because.','supported',$3,$4, now() + interval '1 second')", [a.p.workspaceId, conv, JSON.stringify(report), JSON.stringify(["And then?"])]);
    const doc = (await tx.query("INSERT INTO documents(workspace_id,display_name,name_key,status) VALUES ($1,'d.txt','d.txt','ready') RETURNING id", [a.p.workspaceId])).rows[0].id as string;
    return { conv, doc };
  });
}
const routes = (ids: { conv: string; doc: string }) => [
  ["POST", `/v1/documents/${ids.doc}/retry`, undefined], ["PATCH", `/v1/conversations/${ids.conv}`, { title: "After" }], ["GET", `/v1/conversations/${ids.conv}/export`, undefined],
] as const;

describe("new routes", () => {
  it("require the proxy secret and a session", async () => {
    const a = await account(), ids = await seed(a);
    for (const [method, path, body] of routes(ids)) {
      const init = { method, headers: { "content-type": "application/json" } as Record<string, string>, body: body ? JSON.stringify(body) : undefined };
      expect((await fetch(base + path, init)).status).toBe(403);
      init.headers["x-proxy-secret"] = process.env.PROXY_SECRET!;
      expect((await fetch(base + path, init)).status).toBe(401);
    }
  });
  it("answer 404 across tenants and 400 for a malformed id", async () => {
    const owner = await account(), other = await account(), ids = await seed(owner);
    for (const [method, path, body] of routes(ids)) expect((await other.call(method, path, body)).st).toBe(404);
    for (const [method, path, body] of routes({ conv: "nope", doc: "nope" })) expect((await owner.call(method, path, body)).st).toBe(400);
    expect((await owner.call("GET", `/v1/conversations/${ids.conv}`)).body.conversation.title).toBe("Before");
  });
  it("rename, export and history return the agreed shapes", async () => {
    const a = await account(), { conv, doc } = await seed(a);
    for (const title of ["", "x".repeat(81)]) expect((await a.call("PATCH", `/v1/conversations/${conv}`, { title })).body.error.code).toBe("invalid_request");
    expect((await a.call("PATCH", `/v1/conversations/${conv}`)).st).toBe(400);
    expect(await a.call("PATCH", `/v1/conversations/${conv}`, { title: "  After  " })).toEqual({ st: 200, body: { id: conv, title: "After" } });

    const out = await a.call("GET", `/v1/conversations/${conv}/export`);
    expect(out.st).toBe(200);
    expect(Object.keys(out.body).sort()).toEqual(["filename", "markdown"]);
    expect(out.body.filename).toBe("After.md");

    const [question, answer] = (await a.call("GET", `/v1/conversations/${conv}`)).body.messages;
    expect(question).not.toHaveProperty("report");
    expect(question).not.toHaveProperty("followups");
    expect(answer).toMatchObject({ report, followups: ["And then?"] });

    const retry = await a.call("POST", `/v1/documents/${doc}/retry`);
    expect([retry.st, retry.body.error.code]).toEqual([409, "not_failed"]);
  });
});
