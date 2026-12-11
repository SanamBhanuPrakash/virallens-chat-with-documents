// Dev helper (uses the OWNER connection, bypassing RLS): shows an object is ciphertext and whether its data key still exists. Prints no document text.
import pg from "pg"; import * as store from "../storage.js";
const [ver] = process.argv.slice(2);
const db = new pg.Client({ connectionString: process.env.DATABASE_OWNER_URL }); await db.connect();
const row = (await db.query("SELECT object_key, wrapped_key IS NOT NULL AS has_key, key_version FROM document_versions WHERE id=$1", [ver])).rows[0];
console.log("row:", row ? { has_wrapped_key: row.has_key, key_version: row.key_version } : "gone");
if (row?.object_key) { try { const b = await store.getBytes(row.object_key); console.log("object bytes:", b.length, "magic:", b.subarray(0, 4).toString("latin1"), "plaintext marker present:", b.includes(Buffer.from("ZEBRA-"))); } catch { console.log("object: not found"); } }
await db.end(); process.exit(0);
