import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

process.env.STORAGE_DRIVER = "database";                       // set before the API reads its configuration
process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");
const { app } = await import("../src/app.js");
const core = await import("@virallens/core");

let server: Server, base = "";
const key = `staging/test-${randomUUID()}/x`;
beforeAll(() => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { await core.store.purgeKey(key); server.close(); await core.closePool(); });

describe("upload route of the database storage driver (the whole HTTP path)", () => {
  const body = Buffer.from("hello from the browser");
  const origin = () => process.env.WEB_ORIGIN ?? "http://localhost:3000";
  const link = async () => { const s = await core.store.presignPut(key, body.length, "text/plain", createHash("sha256").update(body).digest("hex")); return { url: base + new URL(s.url).pathname, headers: s.headers }; };
  const put = (url: string, headers: Record<string, string>, bytes: Buffer, from = origin()) => fetch(url, { method: "PUT", headers: { ...headers, origin: from }, body: bytes, signal: AbortSignal.timeout(5000) });

  it("stores exactly the signed bytes and answers (it used to hang)", async () => {
    const l = await link();
    expect((await put(l.url, l.headers, body)).status).toBe(200);
    expect((await core.store.getBytes(key)).equals(body)).toBe(true);
  });
  it("refuses another origin, other content and a forged link", async () => {
    const l = await link();
    expect((await put(l.url, l.headers, body, "https://evil.example")).status).toBe(403);
    expect((await put(l.url, l.headers, Buffer.from("x".repeat(body.length)))).status).toBe(422);
    expect((await put(l.url.slice(0, -3) + "zzz", l.headers, body)).status).toBe(403);
  });
  it("answers the browser's preflight for the web origin only", async () => {
    const l = await link();
    const ok = await fetch(l.url, { method: "OPTIONS", headers: { origin: origin(), "access-control-request-method": "PUT", "access-control-request-headers": "content-type,x-amz-checksum-sha256" } });
    expect(ok.headers.get("access-control-allow-origin")).toBe(origin());
    const bad = await fetch(l.url, { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "PUT" } });
    expect(bad.headers.get("access-control-allow-origin")).toBeNull();
  });
});
