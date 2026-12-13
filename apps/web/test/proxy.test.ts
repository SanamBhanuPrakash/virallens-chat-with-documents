import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { matchRoute } from "../src/lib/proxyRoutes";

process.env.APP_ORIGIN = "https://app.example"; process.env.API_ORIGIN = "https://api.example"; process.env.PROXY_SECRET = "s".repeat(40);
const U = "11111111-1111-4111-8111-111111111111";
const mod = await import("../src/app/api/v1/[...path]/route");
const call = (method: string, path: string, init: { headers?: Record<string, string>; body?: string } = {}) =>
  (mod as any)[method](new NextRequest(`https://app.example/api/v1/${path}`, { method, headers: init.headers, body: init.body }), { params: Promise.resolve({ path: path.split("?")[0]!.split("/") }) }) as Promise<Response>;
let upstream: { url: string; init: RequestInit }[] = [];
beforeEach(() => { upstream = []; vi.stubGlobal("fetch", vi.fn(async (url: URL, init: RequestInit) => { upstream.push({ url: String(url), init }); const h = new Headers({ "content-type": "application/json" }); h.append("set-cookie", "vl_session=aaa; Path=/; HttpOnly"); h.append("set-cookie", "other=bbb; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT"); return new Response("{}", { status: 200, headers: h }); })); });

describe("route allowlist", () => {
  it("allows only known path+method pairs", () => {
    expect(matchRoute("documents/upload-intent", "POST")).toBe(true); expect(matchRoute("documents/upload-intent", "GET")).toBe(false);
    expect(matchRoute(`documents/${U}`, "DELETE")).toBe(true); expect(matchRoute("chat/stream", "POST")).toBe(false);   // SSE is never proxied
    expect(matchRoute("search", "GET")).toBe(true); expect(matchRoute("search", "POST")).toBe(false); expect(matchRoute("documents/bulk-delete", "POST")).toBe(true); expect(matchRoute("documents/bulk-delete", "GET")).toBe(false);
    expect(matchRoute("account/security", "GET")).toBe(true); expect(matchRoute("account/2fa/confirm", "POST")).toBe(true); expect(matchRoute("account/2fa/confirm", "GET")).toBe(false); expect(matchRoute("account/delete", "POST")).toBe(true);
    expect(matchRoute("files/abc", "GET")).toBe(false);   // file downloads go browser → API directly, never through the proxy
    expect(matchRoute("documents/abc", "GET")).toBe(false); expect(matchRoute("../admin", "GET")).toBe(false); expect(matchRoute("healthz", "GET")).toBe(false);
    expect(matchRoute("auth/password/forgot", "POST")).toBe(true); expect(matchRoute("auth/password/forgot", "GET")).toBe(false);
    expect(matchRoute("auth/password/reset", "POST")).toBe(true); expect(matchRoute("auth/password/reset", "GET")).toBe(false);
  });
});
describe("password reset proxy routes", () => {
  it("forwards forgot and reset requests only from our own origin", async () => {
    expect((await call("POST", "auth/password/forgot", { headers: { origin: "https://evil.example", "content-type": "application/json" }, body: '{"email":"a@b.com"}' })).status).toBe(403);
    expect((await call("POST", "auth/password/reset", { headers: { origin: "https://evil.example", "content-type": "application/json" }, body: '{"token":"x","password":"long-password-1"}' })).status).toBe(403);
    const f = await call("POST", "auth/password/forgot", { headers: { origin: "https://app.example", "content-type": "application/json" }, body: '{"email":"a@b.com"}' });
    const r = await call("POST", "auth/password/reset", { headers: { origin: "https://app.example", "content-type": "application/json" }, body: '{"token":"x","password":"long-password-1"}' });
    expect([f.status, r.status]).toEqual([200, 200]);
    expect(upstream.map((u) => u.url)).toEqual(["https://api.example/v1/auth/password/forgot", "https://api.example/v1/auth/password/reset"]);
  });
});
describe("retry, rename and export routes", () => {
  it("allows exactly the new path+method pairs", () => {
    expect(matchRoute(`documents/${U}/retry`, "POST")).toBe(true); expect(matchRoute(`documents/${U}/retry`, "GET")).toBe(false); expect(matchRoute("documents/abc/retry", "POST")).toBe(false);
    expect(matchRoute(`conversations/${U}`, "PATCH")).toBe(true); expect(matchRoute("conversations", "PATCH")).toBe(false);
    expect(matchRoute(`conversations/${U}/export`, "GET")).toBe(true); expect(matchRoute(`conversations/${U}/export`, "POST")).toBe(false);
  });
  it("forwards a rename with its JSON body, only from our own origin", async () => {
    const init = { headers: { origin: "https://app.example", "content-type": "application/json" }, body: '{"title":"Q3"}' };
    expect((await call("PATCH", `conversations/${U}`, init)).status).toBe(200);
    expect(upstream[0]!.url).toBe(`https://api.example/v1/conversations/${U}`); expect(upstream[0]!.init.method).toBe("PATCH"); expect(upstream[0]!.init.body).toBe('{"title":"Q3"}');
    expect((await call("PATCH", `conversations/${U}`, { ...init, headers: { ...init.headers, origin: "https://evil.example" } })).status).toBe(403);
    expect((await call("POST", `documents/${U}/retry`)).status).toBe(403);
    expect(upstream).toHaveLength(1);
  });
});
describe("summary and folder routes", () => {
  it("allows exactly the new path+method pairs", () => {
    expect(matchRoute(`documents/${U}/summary`, "GET")).toBe(true); expect(matchRoute(`documents/${U}/summary`, "POST")).toBe(true);
    expect(matchRoute(`documents/${U}/summary`, "DELETE")).toBe(false); expect(matchRoute("documents/abc/summary", "GET")).toBe(false);
    expect(matchRoute(`collections/${U}`, "PATCH")).toBe(true); expect(matchRoute("collections", "PATCH")).toBe(false); expect(matchRoute(`collections/${U}`, "GET")).toBe(false);
  });
  it("forwards a summary request only from our own origin", async () => {
    expect((await call("POST", `documents/${U}/summary`, { headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await call("POST", `documents/${U}/summary`, { headers: { origin: "https://app.example", "content-type": "application/json" }, body: '{"refresh":true}' })).status).toBe(200);
    expect(upstream).toHaveLength(1); expect(upstream[0]!.init.body).toBe('{"refresh":true}');
  });
});
describe("proxy handler", () => {
  it("forwards EVERY upstream Set-Cookie as a separate header (never comma-joined)", async () => {
    const r = await call("POST", "auth/login", { headers: { origin: "https://app.example", "content-type": "application/json" }, body: "{}" });
    expect(r.headers.getSetCookie()).toEqual(["vl_session=aaa; Path=/; HttpOnly", "other=bbb; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT"]);
  });
  it("strips browser-supplied internal headers, forwards only our cookie, injects the secret", async () => {
    await call("GET", "auth/me", { headers: { "x-proxy-secret": "attacker", "x-proxy-client-ip": "6.6.6.6", "x-forwarded-for": "1.2.3.4, 5.6.7.8", cookie: "evil=1; vl_session=tok123; _ga=9", authorization: "Bearer x" } });
    const h = new Headers(upstream[0]!.init.headers); expect(h.get("x-proxy-secret")).toBe("s".repeat(40)); expect(h.get("cookie")).toBe("vl_session=tok123");
    expect(h.get("x-proxy-client-ip")).toBe("1.2.3.4"); expect(h.get("authorization")).toBeNull();   // client IP is derived server-side, never taken from x-proxy-client-ip
  });
  it("rejects cross-origin mutations, unknown paths, traversal and non-JSON bodies", async () => {
    expect((await call("POST", "auth/login", { headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await call("POST", "auth/login", { headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await call("GET", "admin/users")).status).toBe(404); expect((await call("GET", "documents/../auth/me")).status).toBe(400);
    expect((await call("POST", "documents/upload-intent", { headers: { origin: "https://app.example", "content-type": "text/plain" }, body: "x" })).status).toBe(415);
    expect(upstream).toHaveLength(0);
  });
  it("sets Cache-Control: no-store and allows a bodyless POST (finalize)", async () => {
    const r = await call("POST", `documents/${U}/versions/${U}/finalize`, { headers: { origin: "https://app.example" } });
    expect(r.status).toBe(200); expect(r.headers.get("cache-control")).toBe("no-store");
  });
  it("answers 502 when the upstream is unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); })); expect((await call("GET", "usage")).status).toBe(502);
  });
});
