import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

// Single controlled migrator: owner role + advisory lock so concurrent releases cannot race.
const dir = join(dirname(fileURLToPath(import.meta.url)), "../../migrations");
export async function migrate(ownerUrl: string, appPassword?: string) {
  const c = new pg.Client({ connectionString: ownerUrl });
  await c.connect();
  try {
    await c.query("SELECT pg_advisory_lock(727274)");
    await c.query("CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz DEFAULT now())");
    const done = new Set((await c.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await c.query("BEGIN");
      try {
        await c.query(readFileSync(join(dir, f), "utf8"));
        await c.query("INSERT INTO schema_migrations(version) VALUES ($1)", [f]);
        await c.query("COMMIT");
        console.log(`applied ${f}`);
      } catch (e) { await c.query("ROLLBACK"); throw e; }
    }
    if (appPassword) { try { await c.query(`ALTER ROLE vl_app PASSWORD '${appPassword.replace(/'/g, "''")}'`); } catch { console.warn("could not set the vl_app password (insufficient privilege): set it manually"); } }
    await c.query("SELECT pg_advisory_unlock(727274)");
  } finally { await c.end(); }
}
if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrate.ts")) {
  const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_OWNER_URL;
  if (!url) throw new Error("DATABASE_ADMIN_URL (or DATABASE_OWNER_URL) required");
  migrate(url, process.env.APP_DB_PASSWORD).then(() => console.log("migrations complete")).catch((e) => { console.error(e); process.exit(1); });
}
