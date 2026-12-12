import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** Envelope encryption with AES-256-GCM.
 *  KEK  = master key from APP_MASTER_KEY (base64, 32 bytes), held in the platform's secret store, never in the database.
 *  DEK  = random per object-version key; stored only wrapped by the KEK. Rotation: set APP_MASTER_KEY to the new key and
 *         APP_MASTER_KEY_PREV to the old one; new objects use the new key, old ones still unwrap, and a re-wrap job can migrate them.
 *  The object's storage key is bound in as AAD, so a ciphertext cannot be swapped between objects without detection. */
const MAGIC = Buffer.from("VLE1");
/** A key that is SET but unusable is a configuration error: silently storing files unencrypted would be far worse than failing. */
const parseKey = (v?: string): Buffer | null => { if (!v?.trim()) return null; const b = Buffer.from(v.trim(), "base64"); if (b.length !== 32) throw new Error("APP_MASTER_KEY(_PREV) must be 32 bytes, base64 encoded"); return b; };
export const keyId = (k: Buffer) => createHash("sha256").update(k).digest("hex").slice(0, 8);
const keks = (): Buffer[] => { const out: Buffer[] = []; for (const v of [process.env.APP_MASTER_KEY, process.env.APP_MASTER_KEY_PREV]) { const k = parseKey(v); if (k) out.push(k); } return out; };
export const encryptionEnabled = () => keks().length > 0;
export const generateMasterKey = () => randomBytes(32).toString("base64");

function gcm(key: Buffer, plain: Buffer, aad: Buffer): Buffer {
  const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", key, iv); c.setAAD(aad);
  const ct = Buffer.concat([c.update(plain), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function ungcm(key: Buffer, blob: Buffer, aad: Buffer): Buffer {
  const d = createDecipheriv("aes-256-gcm", key, blob.subarray(0, 12)); d.setAuthTag(blob.subarray(12, 28)); d.setAAD(aad);
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
export function newDek() { return randomBytes(32); }
export function wrapDek(dek: Buffer): { wrapped: Buffer; keyVersion: string } {
  const k = keks()[0]; if (!k) throw new Error("APP_MASTER_KEY is not configured");
  return { wrapped: gcm(k, dek, Buffer.from("vl-dek")), keyVersion: keyId(k) };
}
export function unwrapDek(wrapped: Buffer): Buffer {
  for (const k of keks()) { try { return ungcm(k, wrapped, Buffer.from("vl-dek")); } catch { /* try the previous key */ } }
  throw new Error("cannot unwrap data key: wrong or missing master key (or the key was destroyed)");
}
export function sealObject(dek: Buffer, objectKey: string, plain: Buffer): Buffer { return Buffer.concat([MAGIC, gcm(dek, plain, Buffer.from(objectKey))]); }
export const isSealed = (b: Buffer) => b.length > 32 && b.subarray(0, 4).equals(MAGIC);
export function openObject(dek: Buffer, objectKey: string, blob: Buffer): Buffer {
  if (!isSealed(blob)) throw new Error("object is not sealed");
  return ungcm(dek, blob.subarray(4), Buffer.from(objectKey));
}
/** Convenience for callers holding a version row: returns plaintext whether or not the object was sealed (legacy objects stay readable). */
export function readMaybeSealed(row: { wrapped_key?: Buffer | null }, objectKey: string, bytes: Buffer): Buffer {
  if (!row.wrapped_key) return bytes;
  return openObject(unwrapDek(row.wrapped_key), objectKey, bytes);
}

// ───────── TOTP (RFC 6238): HMAC-SHA1, 30 s step, 6 digits ─────────
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const b32encode = (b: Buffer) => { let bits = 0, v = 0, out = ""; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits > 0) out += B32[(v << (5 - bits)) & 31]; return out; };
export const b32decode = (s: string) => { let bits = 0, v = 0; const out: number[] = []; for (const c of s.replace(/=+$/, "").toUpperCase()) { const i = B32.indexOf(c); if (i < 0) continue; v = (v << 5) | i; bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
export function totpAt(secret: Buffer, step: number): string {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", secret).update(msg).digest(); const o = h[19]! & 15;
  const code = ((h[o]! & 0x7f) << 24) | (h[o + 1]! << 16) | (h[o + 2]! << 8) | h[o + 3]!; return String(code % 1_000_000).padStart(6, "0");
}
/** Returns the matching time step (for replay protection) or null. Accepts ±1 step of clock drift; constant-time comparison. */
export function verifyTotp(secret: Buffer, code: string, now = Date.now(), lastStep?: number | null): number | null {
  const c = code.replace(/\s/g, ""); if (!/^\d{6}$/.test(c)) return null; const cur = Math.floor(now / 30000);
  for (const s of [cur, cur - 1, cur + 1]) { if (lastStep != null && s <= lastStep) continue; const exp = totpAt(secret, s); if (exp.length === c.length && timingSafeEqual(Buffer.from(exp), Buffer.from(c))) return s; }
  return null;
}
export const newRecoveryCodes = (n = 8) => Array.from({ length: n }, () => { const r = randomBytes(5).toString("hex"); return `${r.slice(0, 5)}-${r.slice(5)}`; });
export const hashRecovery = (c: string) => createHash("sha256").update(c.toLowerCase().replace(/[^a-f0-9]/g, "")).digest();
export const otpauthUrl = (email: string, secret: Buffer) => `otpauth://totp/ViralLens:${encodeURIComponent(email)}?secret=${b32encode(secret)}&issuer=ViralLens&algorithm=SHA1&digits=6&period=30`;
// encrypt small secrets (TOTP seed) under the KEK
export const sealSecret = (plain: Buffer) => { const k = keks()[0]; if (!k) throw new Error("APP_MASTER_KEY is not configured"); return gcm(k, plain, Buffer.from("vl-secret")); };
export const openSecret = (blob: Buffer) => { for (const k of keks()) { try { return ungcm(k, blob, Buffer.from("vl-secret")); } catch { /* next */ } } throw new Error("cannot open secret"); };
