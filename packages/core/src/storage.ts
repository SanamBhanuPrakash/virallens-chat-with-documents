import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand, CopyObjectCommand,
  ListObjectVersionsCommand, ListObjectsV2Command, CreateBucketCommand, PutBucketCorsCommand, HeadBucketCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { config } from "./config.js";
import * as db from "./storage-db.js";

/** STORAGE_DRIVER=database swaps every operation below for its Postgres twin. */
const inDb = () => config().STORAGE_DRIVER === "database";

function client(endpoint: string) {
  const c = config();
  return new S3Client({
    region: c.S3_REGION, endpoint, forcePathStyle: c.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: c.S3_ACCESS_KEY_ID, secretAccessKey: c.S3_SECRET_ACCESS_KEY },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
}
let internal: S3Client | undefined, pub: S3Client | undefined;
const s3 = () => (internal ??= client(config().S3_INTERNAL_ENDPOINT));
const s3pub = () => (pub ??= client(config().S3_PUBLIC_ENDPOINT));
const Bucket = () => config().S3_BUCKET;

export const stagingKey = (ws: string, versionId: string, nonce: string) => `staging/${ws}/${versionId}/${nonce}`;
export const objectKey = (ws: string, docId: string, versionId: string) => `docs/${ws}/${docId}/${versionId}`;

/** Presigned PUT bound to exact length, content type and SHA-256 (base64). Signed against the PUBLIC endpoint only. */
export async function presignPut(key: string, size: number, contentType: string, sha256Hex: string, ttl = 300) {
  if (inDb()) return db.presignPut(key, size, contentType, sha256Hex, ttl);
  const b64 = Buffer.from(sha256Hex, "hex").toString("base64");
  const url = await getSignedUrl(s3pub(), new PutObjectCommand({ Bucket: Bucket(), Key: key, ContentType: contentType, ContentLength: size, ChecksumSHA256: b64 }),
    { expiresIn: ttl, signableHeaders: new Set(["content-type", "content-length", "x-amz-checksum-sha256"]), unhoistableHeaders: new Set(["x-amz-checksum-sha256"]) });
  return { url, headers: { "Content-Type": contentType, "x-amz-checksum-sha256": b64 } as Record<string, string> };
}
export async function presignGet(key: string, ttl = 60) {
  // In the database driver objects are sealed and served only through one-time file tickets; this URL only names the origin.
  if (inDb()) return `${db.publicOrigin()}/v1/uploads/${encodeURIComponent(key)}`;
  return getSignedUrl(s3pub(), new GetObjectCommand({ Bucket: Bucket(), Key: key }), { expiresIn: ttl });
}
/** The exact origin a BROWSER will contact for presigned PUT/GET, read from a real presigned URL (not guessed from config).
 *  Path-style: the account endpoint origin. Virtual-hosted style: <bucket>.<endpoint host>. The web CSP connect-src/img-src must list exactly this. */
export { acceptUpload } from "./storage-db.js";
export async function browserStorageOrigin(): Promise<string> { return new URL(await presignGet("origin-probe", 60)).origin; }
export async function head(key: string) {
  if (inDb()) return db.head(key);
  try { const r = await s3().send(new HeadObjectCommand({ Bucket: Bucket(), Key: key })); return { size: Number(r.ContentLength ?? 0) }; }
  catch (e: any) { if (e?.$metadata?.httpStatusCode === 404 || e?.name === "NotFound") return null; throw e; }
}
export async function getBytes(key: string, range?: string): Promise<Buffer> {
  if (inDb()) return db.getBytes(key);
  const r = await s3().send(new GetObjectCommand({ Bucket: Bucket(), Key: key, Range: range }));
  return Buffer.from(await r.Body!.transformToByteArray());
}
export async function copy(src: string, dst: string) {
  if (inDb()) return db.copy(src, dst);
  await s3().send(new CopyObjectCommand({ Bucket: Bucket(), Key: dst, CopySource: `${Bucket()}/${encodeURIComponent(src).replace(/%2F/g, "/")}` }));
}
export async function putBytes(key: string, body: Buffer, contentType: string) {
  if (inDb()) return db.putBytes(key, body, contentType);
  await s3().send(new PutObjectCommand({ Bucket: Bucket(), Key: key, Body: body, ContentType: contentType }));
}
/** Permanent delete incl. versions/delete markers when bucket versioning is on. Verifies absence afterwards. */
export async function purgeKey(key: string): Promise<boolean> {
  if (inDb()) return db.purgeKey(key);
  try {
    const v = await s3().send(new ListObjectVersionsCommand({ Bucket: Bucket(), Prefix: key }));
    const all = [...(v.Versions ?? []), ...(v.DeleteMarkers ?? [])].filter((o) => o.Key === key);
    for (const o of all) await s3().send(new DeleteObjectCommand({ Bucket: Bucket(), Key: key, VersionId: o.VersionId && o.VersionId !== "null" ? o.VersionId : undefined }));
  } catch { /* provider without ListObjectVersions: fall through to plain delete */ }
  await s3().send(new DeleteObjectCommand({ Bucket: Bucket(), Key: key }));
  return (await head(key)) === null;
}
export async function listPrefix(prefix: string) {
  if (inDb()) return db.listPrefix(prefix);
  const r = await s3().send(new ListObjectsV2Command({ Bucket: Bucket(), Prefix: prefix }));
  return (r.Contents ?? []).map((o) => o.Key!).filter(Boolean);
}
export async function ensureBucket(corsOrigins: string[]) {
  if (inDb()) return;   // nothing to create
  try { await s3().send(new HeadBucketCommand({ Bucket: Bucket() })); } catch { await s3().send(new CreateBucketCommand({ Bucket: Bucket() })); }
  await s3().send(new PutBucketCorsCommand({ Bucket: Bucket(), CORSConfiguration: { CORSRules: [{
    AllowedOrigins: corsOrigins, AllowedMethods: ["PUT", "GET", "HEAD"], AllowedHeaders: ["content-type", "x-amz-checksum-sha256", "x-amz-*"], ExposeHeaders: ["ETag"], MaxAgeSeconds: 600 }] } }));
}
