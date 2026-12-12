import pg from "pg";
import { config } from "../config.js";

let pool: pg.Pool | undefined;
export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({ connectionString: config().DATABASE_APP_URL, max: 10, idleTimeoutMillis: 30_000 });
    // An idle connection dropped by the server (restart, failover) is emitted here; without a listener it crashes the process.
    pool.on("error", (e: any) => console.error(JSON.stringify({ level: "error", msg: "idle database connection lost", code: e?.code ?? e?.name })));
  }
  return pool;
}
export async function closePool() { await pool?.end(); pool = undefined; }

export type Tx = pg.PoolClient;

/** The ONLY way to touch tenant tables: one connection, transaction-local GUC, commit/rollback, release. */
export async function withTenantTx<T>(workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!/^[0-9a-f-]{36}$/i.test(workspaceId)) throw new Error("invalid workspace id");
  const c = await getPool().connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.current_workspace_id', $1, true)", [workspaceId]);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Control-plane (users/sessions/tickets/queue functions). No tenant tables here. */
export async function withControlTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const c = await getPool().connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Startup capability probe: pgvector version gates hnsw.iterative_scan (numeric compare, never string). */
export type DbCaps = { pgvector: string; iterativeScan: boolean; trgm: boolean };
export function parseVersion(v: string): number[] { return v.split(".").map((n) => parseInt(n, 10) || 0); }
export function versionGte(v: string, min: string): boolean {
  const a = parseVersion(v), b = parseVersion(min);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}
let caps: DbCaps | undefined;
export async function dbCaps(): Promise<DbCaps> {
  if (caps) return caps;
  const r = await getPool().query("SELECT extname, extversion FROM pg_extension WHERE extname IN ('vector','pg_trgm')");
  const m = new Map(r.rows.map((x) => [x.extname, x.extversion as string]));
  const pgvector = m.get("vector") ?? "0";
  let iterativeScan = versionGte(pgvector, "0.8.0");
  if (iterativeScan) {
    const s = await getPool().query("SELECT 1 FROM pg_settings WHERE name = 'hnsw.iterative_scan'");
    iterativeScan = s.rowCount === 1; // GUC registers lazily on first vector use; the version gate is authoritative
  }
  caps = { pgvector, iterativeScan, trgm: m.has("pg_trgm") };
  return caps;
}
