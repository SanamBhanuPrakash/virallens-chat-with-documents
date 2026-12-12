import { randomBytes, createHash } from "node:crypto";
import { encryptionEnabled, newDek, wrapDek, unwrapDek, sealObject, openObject, readMaybeSealed } from "./crypto.js";
import { config } from "./config.js";
import { getPool, withTenantTx, type Tx } from "./db/index.js";
import { rateHit, type Principal } from "./auth.js";
import * as store from "./storage.js";
import { thumbCache } from "./thumbs.js";
import type { DocumentProgress } from "@virallens/shared";
import { sha256hex, sniffKind, redactAnswersCiting } from "./ingest.js";
import { extOf, isAcceptableName, unsupportedMessage, kindFromExt, mimeForKind } from "./extract/office.js";

export class AppError extends Error { constructor(public status: number, public code: string, msg: string, public extra?: unknown) { super(msg); } }

export function sanitizeFilename(raw: string): string {
  const base = raw.normalize("NFC").split(/[\\/]/).pop() ?? "";
  return base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "").replace(/\s+/g, " ").trim().slice(0, 200);
}
/** Absolute origin for download links. An EMPTY setting (as shipped in .env.example) must fall back, so `||`, never `??`. */
export const apiOrigin = (configured: string | undefined, platform: string | undefined, port: number) => (configured || platform || `http://localhost:${port}`).replace(/\/$/, "");
export const nameKey = (display: string) => display.normalize("NFC").toLowerCase();

export type IntentInput = { filename: string; size: number; sha256: string; mode: "auto" | "new" | "replace"; targetDocumentId?: string; expectedGeneration?: number; collectionId?: string | null };

export async function createUploadIntent(p: Principal, input: IntentInput) {
  const c = config();
  const filename = sanitizeFilename(input.filename);
  const ext = extOf(filename);
  if (!isAcceptableName(filename)) throw new AppError(415, "unsupported_type", unsupportedMessage(filename));
  if (!(input.size > 0) || input.size > c.MAX_UPLOAD_BYTES) throw new AppError(413, "too_large", `Files must be between 1 byte and ${Math.floor(c.MAX_UPLOAD_BYTES / 1048576)} MB.`);
  if (!/^[0-9a-f]{64}$/.test(input.sha256)) throw new AppError(400, "bad_checksum", "sha256 must be 64 hex characters.");
  if ((await rateHit(`upload:${p.userId}`, 86400)) > c.DAILY_UPLOAD_LIMIT) throw new AppError(429, "daily_upload_limit", "Daily upload limit reached.");

  const key = nameKey(filename);
  const res = await withTenantTx(p.workspaceId, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${p.workspaceId}:${key}`]);
    // A foreign-key check bypasses row-level security, so the folder must be proven visible to THIS workspace before it is referenced.
    if (input.collectionId && !(await tx.query("SELECT 1 FROM collections WHERE id=$1", [input.collectionId])).rowCount) throw new AppError(404, "collection_not_found", "That folder does not exist.");
    // The exact same bytes are already a current document: say so instead of storing and indexing them twice. Only 'auto' asks this;
    // 'new' and 'replace' are explicit choices.
    if (input.mode === "auto") {
      const same = (await tx.query(
        `SELECT d.id, d.display_name FROM documents d JOIN document_versions v ON v.id=d.current_version_id
          WHERE d.deleted_at IS NULL AND v.sha256=$1 ORDER BY d.created_at LIMIT 1`, [input.sha256])).rows[0];
      if (same) return { duplicate: { documentId: same.id as string, name: same.display_name as string } };
    }
    // An upload that was started and abandoned (or refused) stops counting once its window closes: the user cannot see or delete it.
    const lim = await tx.query("SELECT (SELECT count(*) FROM documents d WHERE deleted_at IS NULL AND (current_version_id IS NOT NULL OR EXISTS (SELECT 1 FROM document_versions v WHERE v.document_id=d.id AND v.status='uploading' AND v.intent_expires_at > now()))) docs, (SELECT coalesce(sum(size_bytes),0) FROM document_versions WHERE status IN ('stored','processing','ready','ready_with_warnings','superseded')) bytes");
    const ws = (await getPool().query("SELECT max_docs, max_storage_bytes FROM workspaces WHERE id=$1", [p.workspaceId])).rows[0];
    if (input.mode !== "replace" && Number(lim.rows[0].docs) >= ws.max_docs) throw new AppError(403, "doc_quota", `Document limit (${ws.max_docs}) reached. Delete something first.`);
    if (Number(lim.rows[0].bytes) + input.size > Number(ws.max_storage_bytes)) throw new AppError(403, "storage_quota", "Storage quota reached.");

    let docId: string; let versionNo = 1;
    if (input.mode === "replace") {
      if (!input.targetDocumentId) throw new AppError(400, "target_required", "Choose which document to replace.");
      const d = (await tx.query("SELECT id, generation, status FROM documents WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", [input.targetDocumentId])).rows[0];
      if (!d) throw new AppError(404, "not_found", "Document not found.");
      if (input.expectedGeneration !== undefined && d.generation !== input.expectedGeneration) throw new AppError(409, "stale_generation", "This document changed since you opened it. Refresh and try again.");
      docId = d.id;
      versionNo = Number((await tx.query("SELECT coalesce(max(version_no),0)+1 n FROM document_versions WHERE document_id=$1", [docId])).rows[0].n);
    } else {
      if (input.mode === "auto") {
        const dup = await tx.query(
          `SELECT d.id, d.display_name, d.generation, d.status, (SELECT version_no FROM document_versions v WHERE v.id=d.current_version_id) AS version_no
             FROM documents d WHERE d.deleted_at IS NULL AND d.name_key=$1 AND d.current_version_id IS NOT NULL ORDER BY d.created_at`, [key]);
        if (dup.rowCount) return { conflict: dup.rows.map((r) => ({ documentId: r.id, name: r.display_name, versionNo: r.version_no, generation: r.generation, status: r.status })) };
      }
      docId = (await tx.query("INSERT INTO documents(workspace_id, display_name, name_key, collection_id) VALUES ($1,$2,$3,$4) RETURNING id", [p.workspaceId, filename, key, input.collectionId ?? null])).rows[0].id;
    }
    const versionId = (await tx.query("SELECT gen_random_uuid() id")).rows[0].id as string;
    const staging = store.stagingKey(p.workspaceId, versionId, randomBytes(12).toString("hex"));
    const ttl = 300;
    await tx.query(
      `INSERT INTO document_versions(id,workspace_id,document_id,version_no,staging_key,original_filename,mime,expected_size,expected_sha256,intent_expires_at,allow_duplicate)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + ($10 || ' seconds')::interval, $11)`,
      [versionId, p.workspaceId, docId, versionNo, staging, filename, mimeForKind(kindFromExt(ext), ext), input.size, input.sha256, String(ttl), input.mode !== "auto"]);
    return { docId, versionId, versionNo, staging, ttl, mime: mimeForKind(kindFromExt(ext), ext) };
  });
  if ("duplicate" in res) return { duplicate: res.duplicate };
  if ("conflict" in res) return { conflict: res.conflict, name: filename };
  const signed = await store.presignPut(res.staging, input.size, res.mime, input.sha256, res.ttl);
  return { documentId: res.docId, versionId: res.versionId, versionNo: res.versionNo, upload: { method: "PUT" as const, url: signed.url, headers: signed.headers, expiresInSeconds: res.ttl } };
}

/** Verify the staged bytes, FREEZE them into a server-owned immutable key, then cut over atomically. Idempotent. */
export async function finalizeVersion(p: Principal, documentId: string, versionId: string) {
  const v = await withTenantTx(p.workspaceId, async (tx) => (await tx.query(
    `SELECT v.*, d.generation AS doc_gen, d.deleted_at FROM document_versions v JOIN documents d ON d.id=v.document_id WHERE v.id=$1 AND v.document_id=$2`, [versionId, documentId])).rows[0]);
  if (!v || v.deleted_at) throw new AppError(404, "not_found", "Upload not found.");
  if (v.status !== "uploading") return { documentId, versionId, status: v.status, versionNo: v.version_no, idempotent: true };
  if (new Date(v.intent_expires_at) < new Date(Date.now() - 60_000)) { await rejectVersion(p, v, "intent_expired", "The upload window expired. Please try again."); throw new AppError(410, "intent_expired", "The upload window expired. Please try again."); }

  const h = await store.head(v.staging_key);
  if (!h) throw new AppError(409, "object_missing", "The file bytes were not found in storage. Retry the upload.");
  const c = config();
  if (h.size !== Number(v.expected_size) || h.size > c.MAX_UPLOAD_BYTES) { await rejectVersion(p, v, "size_mismatch", "Uploaded size did not match."); throw new AppError(422, "size_mismatch", "Uploaded size did not match what was declared."); }
  const bytes = await store.getBytes(v.staging_key);
  if (sha256hex(bytes) !== v.expected_sha256) { await rejectVersion(p, v, "checksum_mismatch", "Checksum mismatch."); throw new AppError(422, "checksum_mismatch", "Uploaded bytes did not match the declared checksum."); }
  if (!sniffKind(bytes, v.original_filename)) { await rejectVersion(p, v, "bad_magic", "Content does not match file type."); throw new AppError(415, "content_mismatch", "The file content does not match its type (or is not valid text)."); }

  const final = store.objectKey(p.workspaceId, documentId, versionId);
  // Frozen copy: later reuse of the presigned URL cannot alter it. With APP_MASTER_KEY set it is sealed (AES-256-GCM, per-version data key,
  // object key bound as AAD); only the wrapped key is stored in the DB, so destroying it crypto-shreds every copy of the bytes.
  let wrapped: { wrapped: Buffer; keyVersion: string } | null = null;
  if (encryptionEnabled()) {
    // ONE data key per version, claimed before any bytes are written: concurrent finalize calls then seal with the same key.
    const fresh = wrapDek(newDek());
    const k = await withTenantTx(p.workspaceId, async (tx) => (await tx.query("UPDATE document_versions SET wrapped_key=coalesce(wrapped_key,$2), key_version=CASE WHEN wrapped_key IS NULL THEN $3 ELSE key_version END WHERE id=$1 RETURNING wrapped_key, key_version", [versionId, fresh.wrapped, fresh.keyVersion])).rows[0]);
    if (!k) throw new AppError(404, "not_found", "Document was deleted.");
    wrapped = { wrapped: k.wrapped_key, keyVersion: k.key_version };
    await store.putBytes(final, sealObject(unwrapDek(wrapped.wrapped), final, bytes), "application/octet-stream");
  } else await store.putBytes(final, bytes, v.mime);
  const publish = () => withTenantTx(p.workspaceId, async (tx) => {
    const d = (await tx.query("SELECT id, generation, current_version_id, deleted_at FROM documents WHERE id=$1 FOR UPDATE", [documentId])).rows[0];
    const cur = (await tx.query("SELECT status FROM document_versions WHERE id=$1 FOR UPDATE", [versionId])).rows[0];
    if (!d || d.deleted_at) throw new AppError(404, "not_found", "Document was deleted.");
    if (cur.status !== "uploading") return { status: cur.status, versionNo: v.version_no, idempotent: true };
    if (!d.current_version_id && !v.allow_duplicate) {   // first version of an 'auto' upload: a same-named document may have been finalized since the intent
      await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`${p.workspaceId}:${nameKey(v.original_filename)}`]);
      const dup = await tx.query("SELECT d.id, d.display_name, d.generation, d.status, (SELECT version_no FROM document_versions x WHERE x.id=d.current_version_id) AS version_no FROM documents d WHERE d.deleted_at IS NULL AND d.name_key=$1 AND d.current_version_id IS NOT NULL AND d.id<>$2", [nameKey(v.original_filename), documentId]);
      if (dup.rowCount) throw new AppError(409, "name_conflict", "A document with this name was added while you were uploading.", { conflict: dup.rows.map((r) => ({ documentId: r.id, name: r.display_name, versionNo: r.version_no, generation: r.generation, status: r.status })) });
    }
    if (d.current_version_id) {   // a slower, OLDER upload must never replace a newer one that already took over
      const current = (await tx.query("SELECT version_no FROM document_versions WHERE id=$1", [d.current_version_id])).rows[0];
      if (current && current.version_no > v.version_no) throw new AppError(409, "superseded_upload", "A newer version of this document was already uploaded, so this older file was not applied.");
    }
    const gen = d.generation + 1;
    if (d.current_version_id) await tx.query("UPDATE document_versions SET status='superseded' WHERE id=$1 AND status NOT IN ('rejected')", [d.current_version_id]);
    await tx.query("DELETE FROM document_summaries WHERE document_id=$1", [documentId]);   // it described the replaced version
    await tx.query("UPDATE document_versions SET status='stored', object_key=$2, size_bytes=$3, sha256=$4, generation=$5, finalized_at=now(), wrapped_key=$6, key_version=$7 WHERE id=$1", [versionId, final, h.size, v.expected_sha256, gen, wrapped?.wrapped ?? null, wrapped?.keyVersion ?? null]);
    await tx.query("UPDATE documents SET current_version_id=$2, generation=$3, status='processing', display_name=$4, name_key=$5 WHERE id=$1", [documentId, versionId, gen, v.original_filename, nameKey(v.original_filename)]);
    await tx.query("SELECT queue_enqueue('ingest',$1,$2,$3,$4)", [p.workspaceId, documentId, versionId, gen]);
    await tx.query("INSERT INTO usage_events(workspace_id,kind,units,meta) VALUES ($1,'upload',1,$2)", [p.workspaceId, JSON.stringify({ bytes: h.size })]);
    return { status: "stored", versionNo: v.version_no, idempotent: false };
  });
  let out: Awaited<ReturnType<typeof publish>>;
  try { out = await publish(); }
  catch (e) {
    if (e instanceof AppError) {   // refused, so nothing will ever reference the frozen copy: remove it now
      await store.purgeKey(final).catch(() => {});
      if (e.code === "superseded_upload") await rejectVersion(p, v, e.code, e.message);
    }
    throw e;
  }
  thumbCache.dropDocument(documentId);   // the version this one replaced
  store.purgeKey(v.staging_key).catch(() => {});
  return { documentId, versionId, ...out };
}
async function rejectVersion(p: Principal, v: any, code: string, msg: string) {
  await withTenantTx(p.workspaceId, async (tx) => {
    await tx.query("UPDATE document_versions SET status='rejected', error_code=$2, error_message=$3 WHERE id=$1", [v.id, code, msg]);
    const d = (await tx.query("SELECT current_version_id FROM documents WHERE id=$1", [v.document_id])).rows[0];
    if (d && !d.current_version_id) await tx.query("DELETE FROM documents WHERE id=$1", [v.document_id]); // shell never had content
  });
  store.purgeKey(v.staging_key).catch(() => {});
}

const RETRIES_PER_MINUTE = 5;
/** Re-run processing for a current version that failed. The bytes are already frozen server-side, so nothing is uploaded again.
 *  The generation is bumped, so anything still running from the failed attempt is stale and cannot publish or fail the new one. */
export async function retryDocument(p: Principal, documentId: string): Promise<{ status: "queued" }> {
  if ((await rateHit(`retry:${p.userId}`, 60)) > RETRIES_PER_MINUTE) throw new AppError(429, "rate_limited", "Too many retries. Wait a minute and try again.");
  const failedDocument = async (tx: Tx) => {
    // Two statements on purpose: after waiting for the row lock the second one reads what a concurrent retry committed.
    const d = (await tx.query("SELECT generation, current_version_id FROM documents WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", [documentId])).rows[0];
    if (!d) throw new AppError(404, "not_found", "Document not found.");
    const v = (await tx.query("SELECT status, object_key FROM document_versions WHERE id=$1 FOR UPDATE", [d.current_version_id])).rows[0];
    if (v?.status !== "failed" || !v.object_key) throw new AppError(409, "not_failed", "Only a document whose processing failed can be retried.");
    return { versionId: d.current_version_id as string, generation: Number(d.generation) };
  };
  await withTenantTx(p.workspaceId, failedDocument);   // refuse before charging the daily allowance
  // Reprocessing spends the same parsing, OCR and embedding budget as a new upload, so it counts as one.
  if ((await rateHit(`upload:${p.userId}`, 86400)) > config().DAILY_UPLOAD_LIMIT) throw new AppError(429, "daily_upload_limit", "Daily upload limit reached.");
  return withTenantTx(p.workspaceId, async (tx) => {
    const { versionId, generation } = await failedDocument(tx);
    const next = generation + 1;
    await tx.query("UPDATE document_versions SET status='stored', generation=$2, error_code=NULL, error_message=NULL, diagnostics = diagnostics - 'progress' WHERE id=$1", [versionId, next]);
    await tx.query("UPDATE documents SET generation=$2, status='processing' WHERE id=$1", [documentId, next]);
    await tx.query("SELECT queue_enqueue('ingest',$1,$2,$3,$4)", [p.workspaceId, documentId, versionId, next]);
    return { status: "queued" as const };
  });
}

/** What ingestion last recorded. Only meaningful while the document is processing: a failed attempt leaves its last step behind. */
const progressOf = (status: string, diagnostics: any): DocumentProgress | null => (status === "processing" ? diagnostics?.progress ?? null : null);

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]!); } }));
  return out;
}

export async function listDocuments(p: Principal) {
  return (await listDocumentsTagged(p)).documents!;
}
/** The library plus a validator for polling. When `ifNoneMatch` still describes the rows, `documents` is null and storage is not touched.
 *  `etag` is null when a thumbnail could not be loaded, so that the incomplete answer is never treated as current. */
export async function listDocumentsTagged(p: Principal, ifNoneMatch = "") {
  const rows = await withTenantTx(p.workspaceId, async (tx) => (await tx.query(
    `SELECT d.id, d.display_name, d.status, d.generation, d.collection_id, d.created_at, d.purge_state, d.current_version_id, v.wrapped_key,
            v.version_no, v.page_count, v.size_bytes, v.error_code, v.error_message, v.diagnostics,
            (SELECT count(*) FROM document_versions x WHERE x.document_id=d.id AND x.status <> 'rejected') AS version_count
       FROM documents d LEFT JOIN document_versions v ON v.id = d.current_version_id
      WHERE d.deleted_at IS NULL AND (d.current_version_id IS NOT NULL) ORDER BY d.created_at DESC`)).rows);
  thumbCache.prune(p.workspaceId, new Set(rows.map((r) => r.current_version_id as string)));
  // Unsealed thumbnails are presigned for 300 s, so a validator covering one must change before the link dies.
  const window = rows.some((r) => r.diagnostics?.thumb && !r.wrapped_key) ? Math.floor(Date.now() / 150_000) : 0;
  const etag = `W/"d1-${sha256hex(Buffer.from(JSON.stringify([p.workspaceId, window, rows.map(({ wrapped_key, ...row }) => row)]))).slice(0, 32)}"`;
  if (ifNoneMatch.split(",").some((t) => t.trim() === etag)) return { etag, documents: null };
  let incomplete = false;
  const documents = await mapLimit(rows, 8, async (r) => {
    const { wrapped_key, ...row } = r;
    const tkey = `${store.objectKey(p.workspaceId, r.id, r.current_version_id)}.thumb.png`;
    let thumb: string | null = null;
    if (r.diagnostics?.thumb) {
      // Sealed thumbnails are opened server-side and returned as a small data URL, so the storage bucket never exposes readable page images.
      try { thumb = wrapped_key ? await thumbCache.fetch(p.workspaceId, r.id, r.current_version_id, async () => `data:image/png;base64,${openObject(unwrapDek(wrapped_key), tkey, await store.getBytes(tkey)).toString("base64")}`) : await store.presignGet(tkey, 300); } catch { incomplete = true; }
    }
    return { ...row, thumb_url: thumb, progress: progressOf(r.status, r.diagnostics) };
  });
  return { etag: incomplete ? null : etag, documents };
}
export async function getDocument(p: Principal, id: string) {
  return withTenantTx(p.workspaceId, async (tx) => {
    const d = (await tx.query("SELECT id, display_name, status, generation, collection_id, created_at, current_version_id FROM documents WHERE id=$1 AND deleted_at IS NULL", [id])).rows[0];
    if (!d) throw new AppError(404, "not_found", "Document not found.");
    const versions = (await tx.query(`SELECT v.id, v.version_no, v.status, v.size_bytes, v.page_count, v.error_code, v.error_message, v.created_at, v.ready_at, v.diagnostics, v.generation, v.original_filename,
        v.wrapped_key IS NOT NULL AS encrypted, (SELECT count(*) FROM document_tables t WHERE t.version_id=v.id)::int AS tables_count
      FROM document_versions v WHERE v.document_id=$1 AND v.status <> 'rejected' ORDER BY v.version_no DESC`, [id])).rows;
    const pages = (await tx.query("SELECT page_no, mode, error_code, flags, char_length(text) AS chars FROM document_pages WHERE version_id=$1 ORDER BY page_no", [d.current_version_id])).rows;
    const tables = (await tx.query("SELECT id, page_start, page_end, caption, header, rows, confidence FROM document_tables WHERE version_id=$1 ORDER BY position", [d.current_version_id])).rows;
    return { ...d, progress: progressOf(d.status, versions.find((v) => v.id === d.current_version_id)?.diagnostics), versions, pages, tables };
  });
}
export async function sourceUrl(p: Principal, documentId: string, versionId?: string) {
  const r = await withTenantTx(p.workspaceId, async (tx) => (await tx.query(
    `SELECT v.id AS version_id, v.wrapped_key, v.object_key, v.mime, v.status, v.original_filename FROM documents d JOIN document_versions v ON v.document_id=d.id
      WHERE d.id=$1 AND d.deleted_at IS NULL AND v.id = coalesce($2::uuid, d.current_version_id)`, [documentId, versionId ?? null])).rows[0]);
  if (!r?.object_key) throw new AppError(404, "not_found", "Source not available.");
  if (r.wrapped_key) {   // sealed object: hand out a one-time, session-bound download ticket served (and decrypted) by the API, never a storage URL
    const token = randomBytes(32).toString("base64url");
    await getPool().query("INSERT INTO file_tickets(token_hash,user_id,session_id,workspace_id,document_id,version_id,origin,expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7, now() + interval '60 seconds')",
      [createHash("sha256").update(token).digest(), p.userId, p.sessionId, p.workspaceId, documentId, r.version_id, config().WEB_ORIGIN]);
    return { url: `${apiOrigin(config().API_PUBLIC_ORIGIN, process.env.RENDER_EXTERNAL_URL, config().PORT)}/v1/files/${token}`, mime: r.mime, name: r.original_filename, expiresInSeconds: 60 };
  }
  return { url: await store.presignGet(r.object_key, 60), mime: r.mime, name: r.original_filename, expiresInSeconds: 60 };
}
/** Single-use redemption of a download ticket. Re-checks that the session is live and the document is still current/undeleted, then decrypts in memory. */
export async function redeemFileTicket(token: string, origin: string) {
  const t = (await getPool().query(
    `UPDATE file_tickets f SET consumed_at=now() FROM sessions s
      WHERE f.token_hash=$1 AND f.consumed_at IS NULL AND f.expires_at>now() AND f.origin=$2 AND s.id=f.session_id AND s.revoked_at IS NULL AND s.expires_at>now()
      RETURNING f.workspace_id, f.document_id, f.version_id`, [createHash("sha256").update(token).digest(), origin])).rows[0];
  if (!t) return null;
  const r = await withTenantTx(t.workspace_id, async (tx) => (await tx.query(
    `SELECT v.object_key, v.wrapped_key, v.mime, v.original_filename FROM document_versions v JOIN documents d ON d.id=v.document_id
      WHERE v.id=$1 AND d.id=$2 AND d.deleted_at IS NULL`, [t.version_id, t.document_id])).rows[0]);
  if (!r?.object_key) return null;
  const bytes = readMaybeSealed(r, r.object_key, await store.getBytes(r.object_key));
  return { bytes, mime: r.mime as string, name: r.original_filename as string };
}
export async function getPageText(p: Principal, documentId: string, versionId: string, pageNo: number) {
  return withTenantTx(p.workspaceId, async (tx) => (await tx.query(
    `SELECT pg.page_no, pg.mode, pg.text, pg.width, pg.height, pg.flags FROM document_pages pg JOIN document_versions v ON v.id=pg.version_id JOIN documents d ON d.id=v.document_id
      WHERE d.id=$1 AND d.deleted_at IS NULL AND v.id=$2 AND pg.page_no=$3`, [documentId, versionId, pageNo])).rows[0]);
}
/** Step 1–4 of deletion: authorize + tombstone + fence + enqueue purge, all in one commit. After it, nothing can read the document. */
export async function deleteDocument(p: Principal, id: string) {
  const out = await withTenantTx(p.workspaceId, async (tx) => {
    const d = (await tx.query("SELECT id, generation, deleted_at FROM documents WHERE id=$1 FOR UPDATE", [id])).rows[0];
    if (!d) throw new AppError(404, "not_found", "Document not found.");
    if (d.deleted_at) return { status: "already_deleted" };
    await tx.query("UPDATE documents SET deleted_at=now(), status='deleting', purge_state='pending', generation=generation+1 WHERE id=$1", [id]);
    await redactAnswersCiting(tx, id);   // answers and excerpts stop being readable NOW, not when the worker gets to the purge
    await tx.query("DELETE FROM document_summaries WHERE document_id=$1", [id]);
    await tx.query("SELECT queue_enqueue('purge',$1,$2,NULL,0)", [p.workspaceId, id]);
    await tx.query("INSERT INTO audit_events(workspace_id,kind,meta) VALUES ($1,'document.deleted',$2)", [p.workspaceId, JSON.stringify({ document_id: id })]);
    return { status: "access_revoked", purge: "pending" };
  });
  thumbCache.dropDocument(id);
  return out;
}
