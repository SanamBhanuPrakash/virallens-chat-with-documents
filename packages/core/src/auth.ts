import { createHash, randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { withControlTx, withTenantTx } from "./db/index.js";
import { getPool } from "./db/index.js";

const scrypt = promisify(_scrypt) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

// OWASP Password Storage Cheat Sheet lists scrypt N=2^15, r=8, p=3 (≈32 MiB per hash) among its equivalent minimum configurations.
// Parameters are stored WITH each hash, so older hashes (e.g. N=2^17 or 2^14) keep verifying with the parameters they were made with.
export const SCRYPT_DEFAULT = { N: 32768, r: 8, p: 3 } as const;
const MAX_N = 1 << 17;                                        // refuse absurd stored parameters (DoS via a crafted hash string)
/** Node needs maxmem > 128·N·r (+ p·128·r). Sized per hash so a 2^15 hash is bounded to ~36 MiB while a legacy 2^17 hash can still verify. */
const maxmemFor = (N: number, r: number, p: number) => Math.ceil(128 * N * r * 1.1 + 128 * r * p) + (1 << 20);

/** Bounded FIFO semaphore: at most `max` hashes run at once and at most `maxQueue` wait; beyond that callers are refused (503), not queued forever.
 *  A finishing task hands its slot directly to the next waiter, and the slot is released on success, error and rejection alike. */
export class Semaphore {
  private active = 0; private queue: (() => void)[] = [];
  constructor(private max: number, private maxQueue: number) {}
  get running() { return this.active; } get waiting() { return this.queue.length; }
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.max) this.active++;
    else {
      if (this.queue.length >= this.maxQueue) throw Object.assign(new Error("authentication is busy, retry shortly"), { code: "auth_busy" });
      await new Promise<void>((resolve) => this.queue.push(resolve));   // slot is transferred to us: active is unchanged
    }
    try { return await fn(); }
    finally { const next = this.queue.shift(); if (next) next(); else this.active--; }
  }
}
// One process-wide gate for BOTH hashing and verification. 1 when the worker shares this process/container (512 MiB demo), else 2.
const sem = new Semaphore(Number(process.env.SCRYPT_MAX_CONCURRENCY ?? (process.env.ENABLE_EMBEDDED_WORKER === "true" ? 1 : 2)), Number(process.env.SCRYPT_MAX_QUEUE ?? 32));

export async function hashPassword(pw: string): Promise<string> {
  const { N, r, p } = SCRYPT_DEFAULT; const salt = randomBytes(16);
  const key = await sem.run(() => scrypt(pw, salt, 32, { N, r, p, maxmem: maxmemFor(N, r, p) }));
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}`;
}
export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, s, k] = stored.split("$");
  if (alg !== "scrypt" || !n || !r || !p || !s || !k) return false;
  const N = Number(n), R = Number(r), P = Number(p);
  if (!Number.isInteger(N) || N < 16384 || N > MAX_N || (N & (N - 1)) !== 0 || !(R >= 1 && R <= 16) || !(P >= 1 && P <= 8)) return false;
  const key = await sem.run(() => scrypt(pw, Buffer.from(s, "base64"), 32, { N, r: R, p: P, maxmem: maxmemFor(N, R, P) }));
  const want = Buffer.from(k, "base64");
  return want.length === key.length && timingSafeEqual(want, key);
}
// A REAL hash of a throwaway password (computed once, lazily) so logging in as an unknown email costs the same as a wrong password.
let dummy: Promise<string> | undefined;
const dummyHash = () => (dummy ??= hashPassword(randomBytes(12).toString("hex")));
export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest();

export type Principal = { userId: string; workspaceId: string; sessionId: string; email: string };
const SESSION_DAYS = 14;

export async function signup(email: string, password: string, ua?: string): Promise<{ token: string; principal: Principal } | "exists"> {
  const e = email.trim().toLowerCase();
  const hash = await hashPassword(password);
  try {
    return await withControlTx(async (tx) => {
      const ws = await tx.query("INSERT INTO workspaces DEFAULT VALUES RETURNING id");
      const u = await tx.query("INSERT INTO users(workspace_id,email,password_hash) VALUES ($1,$2,$3) RETURNING id", [ws.rows[0].id, e, hash]);
      const { token, sessionId } = await createSession(tx, u.rows[0].id, ua);
      return { token, principal: { userId: u.rows[0].id, workspaceId: ws.rows[0].id, sessionId, email: e } };
    });
  } catch (err: any) {
    if (err?.code === "23505") return "exists";
    throw err;
  }
}
async function createSession(tx: { query: Function }, userId: string, ua?: string) {
  const token = randomBytes(32).toString("base64url");
  const r = await tx.query(
    "INSERT INTO sessions(user_id, token_hash, expires_at, user_agent) VALUES ($1,$2, now() + ($3 || ' days')::interval, $4) RETURNING id",
    [userId, sha256(token), String(SESSION_DAYS), ua?.slice(0, 200) ?? null]);
  return { token, sessionId: r.rows[0].id as string };
}
export type SecondFactorGate = (userId: string) => Promise<"ok" | "needs_2fa" | "bad_2fa">;
export async function login(email: string, password: string, ua?: string, gate?: SecondFactorGate): Promise<{ token: string; principal: Principal } | { second: "needs_2fa" | "bad_2fa" } | null> {
  const e = email.trim().toLowerCase();
  const r = await getPool().query("SELECT id, workspace_id, password_hash FROM users WHERE email = $1", [e]);
  const row = r.rows[0];
  const ok = await verifyPassword(password, row?.password_hash ?? (await dummyHash()));
  if (!row || !ok) return null;
  if (gate) { const g = await gate(row.id); if (g !== "ok") return { second: g }; }   // password was right; the second factor is checked before any session exists
  const { token, sessionId } = await withControlTx((tx) => createSession(tx, row.id, ua));
  return { token, principal: { userId: row.id, workspaceId: row.workspace_id, sessionId, email: e } };
}
export async function principalFromToken(token: string): Promise<Principal | null> {
  const r = await getPool().query(
    `SELECT s.id AS sid, u.id AS uid, u.workspace_id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`, [sha256(token)]);
  const x = r.rows[0];
  return x ? { userId: x.uid, workspaceId: x.workspace_id, sessionId: x.sid, email: x.email } : null;
}
export async function revokeSession(sessionId: string, userId: string) {
  await getPool().query("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND user_id = $2", [sessionId, userId]);
}
export async function listSessions(userId: string) {
  return (await getPool().query("SELECT id, created_at, last_seen_at, expires_at, user_agent FROM sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now() ORDER BY created_at DESC", [userId])).rows;
}

// ───────── One-time SSE tickets ─────────
export async function mintTicket(p: Principal, conversationId: string, origin: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await getPool().query(
    "INSERT INTO stream_tickets(token_hash,user_id,session_id,workspace_id,conversation_id,origin,expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + interval '30 seconds')",
    [sha256(token), p.userId, p.sessionId, p.workspaceId, conversationId, origin]);
  return token;
}
/** Atomic single-use redemption bound to origin + conversation. Session must still be live. */
export async function redeemTicket(token: string, origin: string, conversationId: string): Promise<Principal | null> {
  const r = await getPool().query(
    `UPDATE stream_tickets t SET consumed_at = now()
      FROM sessions s, users u
      WHERE t.token_hash = $1 AND t.consumed_at IS NULL AND t.expires_at > now() AND t.origin = $2 AND t.conversation_id = $3
        AND s.id = t.session_id AND s.revoked_at IS NULL AND s.expires_at > now() AND u.id = t.user_id
      RETURNING t.user_id, t.workspace_id, t.session_id, u.email`, [sha256(token), origin, conversationId]);
  const x = r.rows[0];
  return x ? { userId: x.user_id, workspaceId: x.workspace_id, sessionId: x.session_id, email: x.email } : null;
}
export async function purgeExpiredTickets() {
  await getPool().query("DELETE FROM stream_tickets WHERE expires_at < now() - interval '1 hour'");
  await getPool().query("DELETE FROM file_tickets WHERE expires_at < now() - interval '1 hour'");
  await getPool().query("DELETE FROM password_resets WHERE expires_at < now() - interval '1 day' OR used_at < now() - interval '1 day'");
}

// ───────── Rate limiting (atomic, shared across instances) ─────────
export async function rateHit(key: string, windowSeconds: number): Promise<number> {
  return (await getPool().query("SELECT rate_hit($1,$2) AS n", [key, windowSeconds])).rows[0].n as number;
}
export { withTenantTx };
