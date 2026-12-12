import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";
import { getPool } from "./db/index.js";

/** Database-backed object storage: the same operations the S3 driver offers. The browser uploads to the API with a signed,
 *  short-lived token bound to one key, one length and one SHA-256, which is what a presigned S3 PUT is. */
export const publicOrigin = () => (config().API_PUBLIC_ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://localhost:${config().PORT}`).replace(/\/$/, "");

type Grant = { k: string; s: number; h: string; t: string; e: number };
const mac = (body: string) => createHmac("sha256", config().PROXY_SECRET).update(`upload:${body}`).digest("base64url");
export function signUpload(g: Grant): string { const body = Buffer.from(JSON.stringify(g)).toString("base64url"); return `${body}.${mac(body)}`; }
export function readUpload(token: string, now = Date.now()): Grant | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = Buffer.from(mac(body)), got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const g = JSON.parse(Buffer.from(body, "base64url").toString()) as Grant;
  return g.e > now && g.k.startsWith("staging/") ? g : null;
}

export function presignPut(key: string, size: number, contentType: string, sha256Hex: string, ttl = 300) {
  const token = signUpload({ k: key, s: size, h: sha256Hex, t: contentType, e: Date.now() + ttl * 1000 });
  return { url: `${publicOrigin()}/v1/uploads/${token}`, headers: { "Content-Type": contentType, "x-amz-checksum-sha256": Buffer.from(sha256Hex, "hex").toString("base64") } as Record<string, string> };
}
/** Accepts the browser's upload only if it is exactly what was signed for. */
export async function acceptUpload(token: string, bytes: Buffer): Promise<"ok" | "denied" | "mismatch"> {
  const g = readUpload(token);
  if (!g) return "denied";
  if (bytes.length !== g.s || createHash("sha256").update(bytes).digest("hex") !== g.h) return "mismatch";
  await putBytes(g.k, bytes, g.t);
  return "ok";
}

export async function putBytes(key: string, body: Buffer, contentType: string) {
  await getPool().query(
    `INSERT INTO storage_objects(key, bytes, content_type, size) VALUES ($1,$2,$3,$4)
     ON CONFLICT (key) DO UPDATE SET bytes=EXCLUDED.bytes, content_type=EXCLUDED.content_type, size=EXCLUDED.size`, [key, body, contentType, body.length]);
}
export async function head(key: string) {
  const r = await getPool().query("SELECT size FROM storage_objects WHERE key=$1", [key]);
  return r.rowCount ? { size: r.rows[0].size as number } : null;
}
export async function getBytes(key: string): Promise<Buffer> {
  const r = await getPool().query("SELECT bytes FROM storage_objects WHERE key=$1", [key]);
  if (!r.rowCount) throw Object.assign(new Error("object not found"), { name: "NoSuchKey" });
  return r.rows[0].bytes as Buffer;
}
export async function copy(src: string, dst: string) {
  await getPool().query(
    `INSERT INTO storage_objects(key, bytes, content_type, size) SELECT $2, bytes, content_type, size FROM storage_objects WHERE key=$1
     ON CONFLICT (key) DO UPDATE SET bytes=EXCLUDED.bytes, content_type=EXCLUDED.content_type, size=EXCLUDED.size`, [src, dst]);
}
export async function purgeKey(key: string): Promise<boolean> {
  await getPool().query("DELETE FROM storage_objects WHERE key=$1", [key]);
  return (await head(key)) === null;
}
export async function listPrefix(prefix: string): Promise<string[]> {
  const r = await getPool().query("SELECT key FROM storage_objects WHERE starts_with(key, $1) ORDER BY key LIMIT 1000", [prefix]);
  return r.rows.map((x) => x.key as string);
}
