import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { createHmac, randomBytes } from "node:crypto";
import pg from "pg";
import { closePool, getPool, withTenantTx } from "../src/db/index.js";
import { login, principalFromToken, signup } from "../src/auth.js";
import { changePassword, deleteAccount, requestPasswordReset, resetPassword, totpBegin, totpConfirm } from "../src/account.js";
import { emailEnabled, sendMail, setMailTransport, type MailMessage } from "../src/email.js";
import { sha256 } from "../src/auth.js";

process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");

afterAll(async () => {
  setMailTransport(null);
  await closePool();
});

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const dec = (s: string) => { let bits = 0, v = 0; const o: number[] = []; for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { o.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(o); };
const totp = (sec: Buffer, step: number) => { const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", sec).update(m).digest(); const o = h[19]! & 15; return String((((h[o]! & 127) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!) % 1e6).padStart(6, "0"); };

function extractToken(msg: MailMessage): string {
  const m = /\/reset#token=([A-Za-z0-9_-]+)/.exec(msg.text);
  expect(m).toBeTruthy();
  expect(msg.text).not.toContain("?token=");
  expect(msg.html).toContain(`/reset#token=${m![1]}`);
  expect(msg.html).not.toMatch(/href=/i);   // avoids provider click-tracking wrappers leaking reset tokens
  return m![1]!;
}

describe("email provider and transport", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses to send when EMAIL_PROVIDER=none and no test transport is set", async () => {
    setMailTransport(null);
    expect(emailEnabled()).toBe(false);
    await expect(sendMail({ to: "u@example.com", subject: "s", text: "t", html: "<p>t</p>" })).rejects.toMatchObject({ code: "email_not_configured" });
  });

  it("validates Brevo config, posts to Brevo HTTP API, and handles errors/timeouts without leaking secrets or links", async () => {
    const prev = { EMAIL_PROVIDER: process.env.EMAIL_PROVIDER, BREVO_API_KEY: process.env.BREVO_API_KEY, EMAIL_FROM: process.env.EMAIL_FROM };
    try {
      process.env.EMAIL_PROVIDER = "brevo";
      delete process.env.BREVO_API_KEY;
      delete process.env.EMAIL_FROM;
      vi.resetModules();
      const cfgMissing = await import("../src/config.js");
      expect(() => cfgMissing.config()).toThrow(/BREVO_API_KEY.*EMAIL_FROM/);

      process.env.BREVO_API_KEY = "test-brevo-key-never-leak";
      process.env.EMAIL_FROM = "ViralLens <sender@example.com>";
      vi.resetModules();
      const emailMod = await import("../src/email.js");
      expect(emailMod.emailEnabled()).toBe(true);

      const calls: { url: string; init: RequestInit }[] = [];
      vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return new Response('{"messageId":"123"}', { status: 201 });
      }));
      await emailMod.sendMail({ to: "user@example.com", subject: "Reset", text: "https://app/reset#token=SECRET_TOK", html: "<p>hi</p>" });
      expect(calls).toHaveLength(1);
      expect(calls[0]!.url).toBe("https://api.brevo.com/v3/smtp/email");
      const h = new Headers(calls[0]!.init.headers);
      expect(h.get("api-key")).toBe("test-brevo-key-never-leak");
      expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
        sender: { name: "ViralLens", email: "sender@example.com" },
        to: [{ email: "user@example.com" }],
        subject: "Reset",
      });

      vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key test-brevo-key-never-leak", { status: 401 })));
      await expect(emailMod.sendMail({ to: "user@example.com", subject: "Reset", text: "SECRET_TOK", html: "x" })).rejects.toSatisfy((e: Error) => {
        expect(e.message).toBe("email_http_401");
        expect(e.message).not.toContain("SECRET_TOK");
        expect(e.message).not.toContain("test-brevo-key");
        expect(e.message).not.toContain("user@example.com");
        return true;
      });

      vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise((_res, rej) => {
        init.signal?.addEventListener("abort", () => rej(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })));
      })));
      await expect(emailMod.sendMail({ to: "user@example.com", subject: "Reset", text: "SECRET_TOK", html: "x" }, { timeoutMs: 25 })).rejects.toMatchObject({ code: "email_timeout" });
    } finally {
      if (prev.EMAIL_PROVIDER === undefined) delete process.env.EMAIL_PROVIDER; else process.env.EMAIL_PROVIDER = prev.EMAIL_PROVIDER;
      if (prev.BREVO_API_KEY === undefined) delete process.env.BREVO_API_KEY; else process.env.BREVO_API_KEY = prev.BREVO_API_KEY;
      if (prev.EMAIL_FROM === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = prev.EMAIL_FROM;
      vi.resetModules();
    }
  });
});

describe("password reset core (real Postgres)", () => {
  afterEach(() => {
    setMailTransport(null);
  });

  async function mkUser(suffix: string) {
    const email = `pwr-${suffix}-${Date.now()}-${randomBytes(3).toString("hex")}@example.com`;
    const pw = "Initial-Password-2026!";
    const res = await signup(email, pw);
    if (res === "exists") throw new Error("exists");
    return { email, pw, ...res };
  }

  it("resets password, rejects old password, accepts new, keeps 2FA on, revokes all sessions, and stores only SHA-256", async () => {
    const sent: MailMessage[] = [];
    setMailTransport((m) => { sent.push(m); });

    const { email, pw, token: sess1, principal } = await mkUser("happy");
    const l2 = await login(email, pw);
    expect(l2 && "token" in l2).toBe(true);
    const sess2 = (l2 as { token: string }).token;

    const beg = await totpBegin(principal);
    const sec = dec(beg.secret);
    const step = Math.floor(Date.now() / 30000);
    await totpConfirm(principal, totp(sec, step));

    await requestPasswordReset(email.toUpperCase());
    expect(sent).toHaveLength(1);
    const resetTok = extractToken(sent[0]!);

    const row = (await getPool().query("SELECT token_hash, expires_at, used_at FROM password_resets WHERE user_id=$1", [principal.userId])).rows[0];
    expect(Buffer.isBuffer(row.token_hash)).toBe(true);
    expect(Buffer.compare(row.token_hash, sha256(resetTok))).toBe(0);
    expect(row.used_at).toBeNull();
    const ttlMs = new Date(row.expires_at).getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan(28 * 60_000);
    expect(ttlMs).toBeLessThanOrEqual(31 * 60_000);

    const newPw = "Updated-Password-2027!";
    await resetPassword(resetTok, newPw);

    // Old password fails, new password works, and 2FA is still required
    expect(await login(email, pw)).toBeNull();
    expect(await login(email, newPw, undefined, async () => "needs_2fa")).toEqual({ second: "needs_2fa" });
    const l3 = await login(email, newPw, undefined, async () => "ok");
    expect(l3 && "token" in l3).toBe(true);

    // All earlier sessions are revoked; reset did not sign the user in
    expect(await principalFromToken(sess1)).toBeNull();
    expect(await principalFromToken(sess2)).toBeNull();

    // Activity recorded without tokens or secrets
    const events = await withTenantTx(principal.workspaceId, async (tx) => (await tx.query("SELECT kind, meta FROM audit_events WHERE kind='auth.password_reset'")).rows);
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(resetTok);

    // Reused token is rejected
    await expect(resetPassword(resetTok, "Another-Password-2028!")).rejects.toMatchObject({ status: 400, code: "invalid_token" });
  });

  it("rejects expired, superseded, and password-changed tokens, and sends nothing for unknown emails", async () => {
    const sent: MailMessage[] = [];
    setMailTransport((m) => { sent.push(m); });

    await requestPasswordReset("nobody-here@example.com");
    expect(sent).toHaveLength(0);

    const { email, pw, principal } = await mkUser("lifecycle");

    // Superseded token: requesting a second token voids the first
    await requestPasswordReset(email);
    const tok1 = extractToken(sent[0]!);
    await requestPasswordReset(email);
    const tok2 = extractToken(sent[1]!);
    await expect(resetPassword(tok1, "Attempt-Password-111!")).rejects.toMatchObject({ status: 400, code: "invalid_token" });

    // Password change voids pending reset token
    await changePassword(principal, pw, "Changed-In-Settings-2026!");
    await expect(resetPassword(tok2, "Attempt-Password-222!")).rejects.toMatchObject({ status: 400, code: "invalid_token" });

    // Expired token is rejected
    await requestPasswordReset(email);
    const tok3 = extractToken(sent[2]!);
    const owner = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL });
    await owner.connect();
    await owner.query("UPDATE password_resets SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [sha256(tok3)]);
    await owner.end();
    await expect(resetPassword(tok3, "Attempt-Password-333!")).rejects.toMatchObject({ status: 400, code: "invalid_token" });
  });

  it("two simultaneous resets with one token: strictly one succeeds", async () => {
    const sent: MailMessage[] = [];
    setMailTransport((m) => { sent.push(m); });
    const { email } = await mkUser("race");

    await requestPasswordReset(email);
    const tok = extractToken(sent[0]!);

    const results = await Promise.allSettled([
      resetPassword(tok, "Race-Winner-Password-1!"),
      resetPassword(tok, "Race-Winner-Password-2!"),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r) => r.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0] as PromiseRejectedResult).reason).toMatchObject({ status: 400, code: "invalid_token" });
  });

  it("cascades reset tokens when the account is deleted", async () => {
    const sent: MailMessage[] = [];
    setMailTransport((m) => { sent.push(m); });
    const { email, pw, principal } = await mkUser("erase");

    await requestPasswordReset(email);
    expect((await getPool().query("SELECT count(*)::int n FROM password_resets WHERE user_id=$1", [principal.userId])).rows[0].n).toBe(1);
    await deleteAccount(principal, pw);
    expect((await getPool().query("SELECT count(*)::int n FROM password_resets WHERE user_id=$1", [principal.userId])).rows[0].n).toBe(0);
  });
});
