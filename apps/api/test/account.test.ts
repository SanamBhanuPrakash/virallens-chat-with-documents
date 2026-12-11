import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");   // 2FA needs a master key; CI has none
const { app } = await import("../src/app.js");
const { closePool } = await import("@virallens/core");

const SECRET = process.env.PROXY_SECRET!;
let server: Server, base = "";
beforeAll(() => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { server.close(); await closePool(); });

function client() {
  let cookie = ""; const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  return async (method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { "content-type": "application/json", "x-proxy-secret": SECRET, "x-proxy-client-ip": ip, ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie?.() ?? []; if (sc.length) cookie = sc.map((x) => x.split(";")[0]).join("; ");
    return { st: r.status, body: (await r.json().catch(() => null)) as any };
  };
}
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const dec = (s: string) => { let bits = 0, v = 0; const o: number[] = []; for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (sec: Buffer, step: number) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", sec).update(m).digest(); const o = h[19]! & 15; return String((((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1e6).padStart(6, "0"); };

describe("account security (real Postgres)", () => {
  it("new routes refuse unauthenticated callers", async () => {
    const a = client();
    for (const [m, p] of [["GET", "/v1/account/security"], ["POST", "/v1/account/password"], ["POST", "/v1/account/2fa/begin"], ["GET", "/v1/account/export"], ["POST", "/v1/account/delete"], ["GET", "/v1/search?q=abc"], ["POST", "/v1/documents/bulk-delete"]] as const)
      expect((await a(m, p, m === "POST" ? {} : undefined)).st, `${m} ${p}`).toBe(401);
  });
  it("download tickets: bad shape, missing origin and wrong origin are all 401", async () => {
    expect((await fetch(`${base}/v1/files/short`, { headers: { origin: process.env.WEB_ORIGIN! } })).status).toBe(401);
    expect((await fetch(`${base}/v1/files/${"a".repeat(43)}`)).status).toBe(401);
    expect((await fetch(`${base}/v1/files/${"a".repeat(43)}`, { headers: { origin: "https://evil.example" } })).status).toBe(401);
    expect((await fetch(`${base}/v1/files/${"a".repeat(43)}`, { headers: { origin: process.env.WEB_ORIGIN! } })).status).toBe(401);   // well-formed but unknown
  });
  it("2FA, recovery codes, password change, export and account erasure work end to end", async () => {
    const email = `acct${Date.now()}@example.com`, pw = "Alpha-Beta-2026-x", pw2 = "Gamma-Delta-2027-y";
    const a = client(); expect((await a("POST", "/v1/auth/signup", { email, password: pw })).st).toBe(201);
    const beg = await a("POST", "/v1/account/2fa/begin"); expect(beg.st).toBe(200); const sec = dec(beg.body.secret); const step = Math.floor(Date.now() / 30000);
    expect((await a("POST", "/v1/account/2fa/confirm", { code: "000000" })).st).toBe(422);
    const cf = await a("POST", "/v1/account/2fa/confirm", { code: totp(sec, step) }); expect(cf.body.recoveryCodes).toHaveLength(8);
    const b = client(); const l1 = await b("POST", "/v1/auth/login", { email, password: pw }); expect(l1.st).toBe(401); expect(l1.body.error.code).toBe("needs_2fa");
    expect((await b("POST", "/v1/auth/login", { email, password: pw, code: totp(sec, step) })).st).toBe(401);        // that step was used at setup: replay refused
    expect((await b("POST", "/v1/auth/login", { email, password: pw, code: totp(sec, step + 1) })).st).toBe(200);
    const c = client(); expect((await c("POST", "/v1/auth/login", { email, password: pw, code: cf.body.recoveryCodes[0] })).st).toBe(200);
    expect((await client()("POST", "/v1/auth/login", { email, password: pw, code: cf.body.recoveryCodes[0] })).st).toBe(401);   // single use
    expect((await a("POST", "/v1/account/password", { current: "wrong-wrong-1", next: pw2 })).st).toBe(403);
    expect((await a("POST", "/v1/account/password", { current: pw, next: pw2 })).st).toBe(200);
    expect((await b("GET", "/v1/auth/me")).st).toBe(401); expect((await c("GET", "/v1/auth/me")).st).toBe(401); expect((await a("GET", "/v1/auth/me")).st).toBe(200);
    const ex = await a("GET", "/v1/account/export"); expect(ex.body.account.email).toBe(email); expect(JSON.stringify(ex.body)).not.toMatch(/password_hash|secret_enc|scrypt\$/);
    expect((await a("POST", "/v1/account/delete", { password: pw2, confirm: "DELETE" })).st).toBe(422);               // 2FA code required
    expect((await a("POST", "/v1/account/delete", { password: pw2, code: cf.body.recoveryCodes[1], confirm: "DELETE" })).st).toBe(200);
    expect((await a("GET", "/v1/auth/me")).st).toBe(401);
    expect((await client()("POST", "/v1/auth/login", { email, password: pw2 })).st).toBe(401);
  });
});
