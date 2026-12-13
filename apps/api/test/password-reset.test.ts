import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import type { MailMessage } from "@virallens/core";

process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");
const { app } = await import("../src/app.js");
const { closePool, getPool, setMailTransport, sha256 } = await import("@virallens/core");

const SECRET = process.env.PROXY_SECRET!;
let server: Server, base = "";
beforeAll(() => { server = app.listen(0); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(async () => { setMailTransport(null); server.close(); await closePool(); });
afterEach(() => { setMailTransport(null); });

function client(fixedIp?: string) {
  let cookie = "";
  const ip = fixedIp ?? `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", "x-proxy-secret": SECRET, "x-proxy-client-ip": ip, ...(cookie ? { cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.getSetCookie?.() ?? [];
    if (sc.length) cookie = sc.map((x) => x.split(";")[0]).join("; ");
    return { st: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as any };
  };
  return { call, ip, hasCookie: () => !!cookie };
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const dec = (s: string) => { let bits = 0, v = 0; const o: number[] = []; for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (sec: Buffer, step: number) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", sec).update(m).digest(); const o = h[19]! & 15; return String((((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1e6).padStart(6, "0"); };

function mailBox(delayMs = 0) {
  const sent: MailMessage[] = [];
  let notify: (() => void) | null = null;
  setMailTransport(async (m) => {
    if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    sent.push(m);
    notify?.();
  });
  const waitNext = () => new Promise<MailMessage>((resolve) => {
    if (sent.length) return resolve(sent[sent.length - 1]!);
    notify = () => { notify = null; resolve(sent[sent.length - 1]!); };
  });
  return { sent, waitNext };
}

const extractToken = (m: MailMessage) => /\/reset#token=([A-Za-z0-9_-]+)/.exec(m.text)![1]!;

describe("password reset HTTP API (real Postgres)", () => {
  it("requires X-Proxy-Secret on both forgot and reset routes", async () => {
    expect((await fetch(base + "/v1/auth/password/forgot", { method: "POST", headers: { "content-type": "application/json" }, body: '{"email":"a@b.com"}' })).status).toBe(403);
    expect((await fetch(base + "/v1/auth/password/reset", { method: "POST", headers: { "content-type": "application/json" }, body: '{"token":"abc","password":"long-password-1"}' })).status).toBe(403);
  });

  it("returns 501 not_configured identically for known and unknown emails when EMAIL_PROVIDER=none", async () => {
    const email = `none${Date.now()}@example.com`;
    const c = client();
    expect((await c.call("POST", "/v1/auth/signup", { email, password: "Initial-Password-2026!" })).st).toBe(201);
    const known = await client().call("POST", "/v1/auth/password/forgot", { email });
    const unknown = await client().call("POST", "/v1/auth/password/forgot", { email: `unknown${Date.now()}@example.com` });
    expect(known.st).toBe(501);
    expect(unknown.st).toBe(501);
    expect(known.body.error.code).toBe("not_configured");
    expect(unknown.body.error.code).toBe("not_configured");
  });

  it("returns identical 200 response for known and unknown addresses and sends email AFTER responding", async () => {
    const box = mailBox(150);
    const email = `timing${Date.now()}@example.com`;
    expect((await client().call("POST", "/v1/auth/signup", { email, password: "Initial-Password-2026!" })).st).toBe(201);

    const t0 = performance.now();
    const known = await client().call("POST", "/v1/auth/password/forgot", { email });
    const elapsed = performance.now() - t0;
    const unknown = await client().call("POST", "/v1/auth/password/forgot", { email: `missing${Date.now()}@example.com` });

    expect(known.st).toBe(200);
    expect(unknown.st).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(elapsed).toBeLessThan(120);   // response returned before the 150 ms email send finished
    const msg = await box.waitNext();
    expect(msg.to).toBe(email);
    expect(box.sent).toHaveLength(1);
  });

  it("full flow: forgot -> reset signs out all sessions, keeps 2FA on, enforces password rules, rejects reused/expired/superseded tokens, handles race", async () => {
    const box = mailBox();
    const email = `flow${Date.now()}@example.com`;
    const pw1 = "First-Password-2026!";
    const pw2 = "Second-Password-2027!";

    // Sign up on device A, enable 2FA, sign in on device B
    const devA = client();
    expect((await devA.call("POST", "/v1/auth/signup", { email, password: pw1 })).st).toBe(201);
    const beg = await devA.call("POST", "/v1/account/2fa/begin");
    const sec = dec(beg.body.secret);
    const step = Math.floor(Date.now() / 30000);
    const cf = await devA.call("POST", "/v1/account/2fa/confirm", { code: totp(sec, step - 1) });
    expect(cf.st).toBe(200);

    const devB = client();
    expect((await devB.call("POST", "/v1/auth/login", { email, password: pw1, code: totp(sec, step) })).st).toBe(200);
    expect((await devA.call("GET", "/v1/auth/me")).st).toBe(200);
    expect((await devB.call("GET", "/v1/auth/me")).st).toBe(200);

    // Request reset 1, then request reset 2 (supersedes 1)
    expect((await client().call("POST", "/v1/auth/password/forgot", { email })).st).toBe(200);
    const msg1 = await box.waitNext();
    const tok1 = extractToken(msg1);
    box.sent.length = 0;

    expect((await client().call("POST", "/v1/auth/password/forgot", { email })).st).toBe(200);
    const msg2 = await box.waitNext();
    const tok2 = extractToken(msg2);

    // Superseded token 1 fails with 400
    const sup = await client().call("POST", "/v1/auth/password/reset", { token: tok1, password: pw2 });
    expect(sup.st).toBe(400);
    expect(sup.body.error.message).toMatch(/link is invalid or has expired/i);

    // Short password fails validation WITHOUT consuming tok2
    const short = await client().call("POST", "/v1/auth/password/reset", { token: tok2, password: "short" });
    expect(short.st).toBe(400);

    // Two simultaneous resets with tok2: strictly one succeeds
    const anon1 = client(), anon2 = client();
    const [r1, r2] = await Promise.all([
      anon1.call("POST", "/v1/auth/password/reset", { token: tok2, password: pw2 }),
      anon2.call("POST", "/v1/auth/password/reset", { token: tok2, password: pw2 }),
    ]);
    expect([r1.st, r2.st].sort()).toEqual([200, 400]);
    expect(anon1.hasCookie()).toBe(false);
    expect(anon2.hasCookie()).toBe(false);

    // Reused token fails
    expect((await client().call("POST", "/v1/auth/password/reset", { token: tok2, password: "Third-Password-2028!" })).st).toBe(400);

    // Both existing sessions signed out
    expect((await devA.call("GET", "/v1/auth/me")).st).toBe(401);
    expect((await devB.call("GET", "/v1/auth/me")).st).toBe(401);

    // Old password fails; new password requires 2FA and succeeds with TOTP
    expect((await client().call("POST", "/v1/auth/login", { email, password: pw1 })).st).toBe(401);
    const need2fa = await client().call("POST", "/v1/auth/login", { email, password: pw2 });
    expect(need2fa.st).toBe(401);
    expect(need2fa.body.error.code).toBe("needs_2fa");
    expect((await client().call("POST", "/v1/auth/login", { email, password: pw2, code: totp(sec, step + 1) })).st).toBe(200);

    // Expired token rejected
    box.sent.length = 0;
    expect((await client().call("POST", "/v1/auth/password/forgot", { email })).st).toBe(200);
    const msg3 = await box.waitNext();
    const tok3 = extractToken(msg3);
    await getPool().query("UPDATE password_resets SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [sha256(tok3)]);
    expect((await client().call("POST", "/v1/auth/password/reset", { token: tok3, password: "Fourth-Password-2029!" })).st).toBe(400);
  });

  it("enforces rate limits: forgot 3/email/hr, forgot 10/IP/hr, and reset 10/IP/15m", async () => {
    await getPool().query("SELECT 1");
    mailBox();

    // 3 per email per hour across different IPs
    const targetEmail = `rl-email-${Date.now()}@example.com`;
    for (let i = 0; i < 3; i++) expect((await client().call("POST", "/v1/auth/password/forgot", { email: targetEmail })).st).toBe(200);
    expect((await client().call("POST", "/v1/auth/password/forgot", { email: targetEmail })).st).toBe(429);

    // 10 per IP per hour across different emails
    const spammer = client(`198.51.100.${Math.floor(Math.random() * 200) + 10}`);
    for (let i = 0; i < 10; i++) expect((await spammer.call("POST", "/v1/auth/password/forgot", { email: `rl-ip-${i}-${Date.now()}@example.com` })).st).toBe(200);
    expect((await spammer.call("POST", "/v1/auth/password/forgot", { email: `rl-ip-11-${Date.now()}@example.com` })).st).toBe(429);

    // 10 per IP per 15 minutes on reset
    const guesser = client(`203.0.113.${Math.floor(Math.random() * 200) + 10}`);
    for (let i = 0; i < 10; i++) expect((await guesser.call("POST", "/v1/auth/password/reset", { token: `bad-token-${i}`, password: "Valid-Password-2026!" })).st).toBe(400);
    expect((await guesser.call("POST", "/v1/auth/password/reset", { token: "bad-token-11", password: "Valid-Password-2026!" })).st).toBe(429);
  });
});
