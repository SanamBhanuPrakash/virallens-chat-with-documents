import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { app } from "../src/app.js";
import { closePool, getPool } from "@virallens/core";

const SECRET = process.env.PROXY_SECRET!;
let server: Server, base = "";
beforeAll(async () => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.close(); await closePool(); });
const post = (path: string, headers: Record<string, string>, body: unknown = {}) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("API boundary: only the Next.js proxy may call JSON routes", () => {
  it("rejects a missing, wrong, or truncated X-Proxy-Secret with 403", async () => {
    expect((await fetch(base + "/v1/documents")).status).toBe(403);
    expect((await fetch(base + "/v1/documents", { headers: { "x-proxy-secret": "wrong" + SECRET } })).status).toBe(403);
    expect((await fetch(base + "/v1/documents", { headers: { "x-proxy-secret": SECRET.slice(0, -1) } })).status).toBe(403);
    expect((await fetch(base + "/v1/documents", { headers: { "x-proxy-secret": SECRET } })).status).toBe(401);   // secret alone is not user authorization
  });
  it("health endpoints need no secret and leak nothing sensitive", async () => {
    expect((await fetch(base + "/healthz")).status).toBe(200);
    const r = await (await fetch(base + "/readyz")).json(); expect(JSON.stringify(r)).not.toMatch(/postgres:\/\/|password|secret/i);
  });
  it("login throttling keys on the proxy-supplied client IP: forged X-Forwarded-For cannot dodge or poison it", async () => {
    await getPool().query("SELECT 1");
    const ip = `203.0.113.${Math.floor(Math.random() * 250) + 1}`; const email = `throttle${Date.now()}@example.com`; const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post("/v1/auth/login", { "x-proxy-secret": SECRET, "x-proxy-client-ip": ip, "x-forwarded-for": `10.9.8.${i}, 1.2.3.${i}` }, { email, password: "wrong password" })).status);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true); expect(codes.slice(10).every((c) => c === 429)).toBe(true);
    // a different real client is unaffected by someone else's lockout
    expect((await post("/v1/auth/login", { "x-proxy-secret": SECRET, "x-proxy-client-ip": "198.51.100.77" }, { email, password: "wrong password" })).status).toBe(401);
  });
  it("the SSE route ignores cookies and secrets: only a valid one-time ticket in Authorization works", async () => {
    const body = { conversationId: "11111111-1111-4111-8111-111111111111", question: "hi" };
    expect((await post("/v1/chat/stream", { "x-proxy-secret": SECRET, origin: process.env.WEB_ORIGIN! }, body)).status).toBe(401);
    expect((await post("/v1/chat/stream", { authorization: "Bearer " + "a".repeat(43), origin: process.env.WEB_ORIGIN! }, body)).status).toBe(401);
    expect((await post("/v1/chat/stream", { authorization: "Bearer " + "a".repeat(43), origin: "https://evil.example" }, body)).status).toBe(401);
  });
  it("CORS preflight on the SSE route allows only the configured web origin", async () => {
    const ok = await fetch(base + "/v1/chat/stream", { method: "OPTIONS", headers: { origin: process.env.WEB_ORIGIN!, "access-control-request-method": "POST" } });
    const bad = await fetch(base + "/v1/chat/stream", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "POST" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe(process.env.WEB_ORIGIN); expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });
});
