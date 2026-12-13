import { thumbCache } from "./thumbs.js";
import { getPool, withTenantTx, withControlTx } from "./db/index.js";
import { hashPassword, verifyPassword, rateHit, sha256, type Principal } from "./auth.js";
import { config } from "./config.js";
import { emailEnabled, sendMail } from "./email.js";
import { AppError } from "./documents.js";
import { encryptionEnabled, openSecret, sealSecret, verifyTotp, otpauthUrl, b32encode, newRecoveryCodes, hashRecovery } from "./crypto.js";
import { randomBytes } from "node:crypto";

/** Records a security-relevant event in the user's own activity log (no secrets, no document text). */
export async function recordActivity(workspaceId: string, kind: string, meta: Record<string, unknown> = {}) {
  await withTenantTx(workspaceId, (tx) => tx.query("INSERT INTO audit_events(workspace_id,kind,meta) VALUES ($1,$2,$3)", [workspaceId, kind, JSON.stringify(meta)])).catch(() => {});
}
export async function activity(p: Principal, limit = 100) {
  return withTenantTx(p.workspaceId, async (tx) => (await tx.query("SELECT id, kind, meta, created_at FROM audit_events ORDER BY id DESC LIMIT $1", [Math.min(limit, 200)])).rows);
}

// ───────── Password change ─────────
export async function changePassword(p: Principal, current: string, next: string) {
  if ((await rateHit(`pwchange:${p.userId}`, 3600)) > 10) throw new AppError(429, "rate_limited", "Too many attempts. Try again later.");
  const row = (await getPool().query("SELECT password_hash FROM users WHERE id=$1", [p.userId])).rows[0];
  if (!row || !(await verifyPassword(current, row.password_hash))) throw new AppError(403, "invalid_credentials", "Your current password is incorrect.");
  if (next === current) throw new AppError(422, "same_password", "Choose a password you have not used just now.");
  const hash = await hashPassword(next);
  await withControlTx(async (tx) => {
    await tx.query("UPDATE users SET password_hash=$2, password_changed_at=now() WHERE id=$1", [p.userId, hash]);
    await tx.query("UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [p.userId]);
    await tx.query("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL", [p.userId, p.sessionId]);   // every other device is signed out
  });
  await recordActivity(p.workspaceId, "auth.password_changed");
  return { ok: true };
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ───────── Password reset (forgot password) ─────────
/** Creates a single-use 30-minute reset token if the account exists and returns a delivery callback so HTTP handlers can send after responding. */
export async function preparePasswordReset(rawEmail: string): Promise<(() => Promise<void>) | null> {
  if (!emailEnabled()) throw new AppError(501, "not_configured", "Password reset by email is not available on this server.");
  const e = rawEmail.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const hash = sha256(token);
  const exists = await withControlTx(async (tx) => {
    const u = (await tx.query("SELECT id FROM users WHERE email=$1 FOR UPDATE", [e])).rows[0];
    if (!u) return false;
    await tx.query("UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [u.id]);
    await tx.query("INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '30 minutes')", [u.id, hash]);
    return true;
  });
  if (!exists) return null;
  const base = config().WEB_ORIGIN.replace(/\/$/, "");
  const link = `${base}/reset#token=${token}`;
  const safeLink = escapeHtml(link);
  return () => sendMail({
    to: e,
    subject: "Reset your ViralLens password",
    text: `You asked to reset your ViralLens password.\n\nOpen this link to choose a new password (valid for 30 minutes, single use):\n${link}\n\nIf you did not request this, you can safely ignore this email.`,
    html: `<p>You asked to reset your ViralLens password.</p><p>Open this link to choose a new password (valid for 30 minutes, single use):</p><p>${safeLink}</p><p>If you didn't request this, you can safely ignore this email.</p>`,
  });
}

export async function requestPasswordReset(rawEmail: string): Promise<void> {
  const deliver = await preparePasswordReset(rawEmail);
  if (deliver) await deliver();
}

/** Atomically consumes a reset token, updates the password, revokes ALL sessions (keeping 2FA on), and voids any remaining reset tokens. */
export async function resetPassword(token: string, newPassword: string) {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length > 256) throw new AppError(400, "invalid_token", "This reset link is invalid or has expired.");
  if (newPassword.length < 10 || newPassword.length > 200) throw new AppError(400, "invalid_request", "Use at least 10 characters");
  const workspaceId = await withControlTx(async (tx) => {
    const r = await tx.query(
      "UPDATE password_resets SET used_at=now() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() RETURNING user_id",
      [sha256(trimmed)]
    );
    const userId = r.rows[0]?.user_id as string | undefined;
    if (!userId) throw new AppError(400, "invalid_token", "This reset link is invalid or has expired.");
    const hash = await hashPassword(newPassword);
    const u = await tx.query("UPDATE users SET password_hash=$2, password_changed_at=now() WHERE id=$1 RETURNING workspace_id", [userId, hash]);
    await tx.query("UPDATE password_resets SET used_at=now() WHERE user_id=$1 AND used_at IS NULL", [userId]);
    await tx.query("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [userId]);
    return u.rows[0]?.workspace_id as string | undefined;
  });
  if (workspaceId) await recordActivity(workspaceId, "auth.password_reset");
  return { ok: true as const };
}
export async function revokeOtherSessions(p: Principal) {
  const r = await getPool().query("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND id<>$2 AND revoked_at IS NULL", [p.userId, p.sessionId]);
  await recordActivity(p.workspaceId, "auth.sessions_revoked", { count: r.rowCount });
  return { revoked: r.rowCount };
}

/** Re-authentication for destructive actions. Limited, so a stolen session cannot be used to guess the password. */
async function confirmPassword(userId: string, password: string) {
  if ((await rateHit(`pwcheck:${userId}`, 3600)) > 10) throw new AppError(429, "rate_limited", "Too many attempts. Try again later.");
  const u = (await getPool().query("SELECT password_hash FROM users WHERE id=$1", [userId])).rows[0];
  if (!u || !(await verifyPassword(password, u.password_hash))) throw new AppError(403, "invalid_credentials", "Your password is incorrect.");
}

// ───────── Two-factor (TOTP) ─────────
export async function totpStatus(userId: string) {
  const r = (await getPool().query("SELECT confirmed_at, cardinality(recovery_hashes) AS recovery_left FROM user_totp WHERE user_id=$1", [userId])).rows[0];
  return { enabled: !!r?.confirmed_at, recoveryCodesLeft: r?.confirmed_at ? Number(r.recovery_left) : 0, available: encryptionEnabled() };
}
export async function totpBegin(p: Principal) {
  if (!encryptionEnabled()) throw new AppError(501, "not_configured", "Two-factor needs APP_MASTER_KEY to be set on the server.");
  if ((await totpStatus(p.userId)).enabled) throw new AppError(409, "already_enabled", "Two-factor is already on.");
  const secret = randomBytes(20);
  await getPool().query(
    `INSERT INTO user_totp(user_id, secret_enc) VALUES ($1,$2) ON CONFLICT (user_id) DO UPDATE SET secret_enc=$2, confirmed_at=NULL, last_step=NULL, recovery_hashes='{}'`, [p.userId, sealSecret(secret)]);
  return { secret: b32encode(secret), otpauth: otpauthUrl(p.email, secret) };
}
export async function totpConfirm(p: Principal, code: string) {
  if ((await rateHit(`totp:${p.userId}`, 300)) > 8) throw new AppError(429, "rate_limited", "Too many attempts. Wait a few minutes.");
  const r = (await getPool().query("SELECT secret_enc, confirmed_at FROM user_totp WHERE user_id=$1", [p.userId])).rows[0];
  if (!r || r.confirmed_at) throw new AppError(409, "not_pending", "Start two-factor setup first.");
  const step = verifyTotp(openSecret(r.secret_enc), code);
  if (step === null) throw new AppError(422, "bad_code", "That code is not right. Check the time on your phone and try the next code.");
  const codes = newRecoveryCodes(8);
  await getPool().query("UPDATE user_totp SET confirmed_at=now(), last_step=$2, recovery_hashes=$3 WHERE user_id=$1", [p.userId, step, codes.map(hashRecovery)]);
  await recordActivity(p.workspaceId, "auth.2fa_enabled");
  return { recoveryCodes: codes };   // shown exactly once
}
export async function totpDisable(p: Principal, password: string, code: string) {
  await confirmPassword(p.userId, password);
  const ok = await checkSecondFactor(p.userId, code);
  if (!ok) throw new AppError(422, "bad_code", "That code is not right.");
  await getPool().query("DELETE FROM user_totp WHERE user_id=$1", [p.userId]);
  await recordActivity(p.workspaceId, "auth.2fa_disabled");
  return { ok: true };
}
/** Validates a TOTP code (once per time step) or a one-time recovery code. Brute-force limited per user. */
export async function checkSecondFactor(userId: string, code: string): Promise<boolean> {
  if ((await rateHit(`totp:${userId}`, 300)) > 8) throw new AppError(429, "rate_limited", "Too many attempts. Wait a few minutes.");
  const r = (await getPool().query("SELECT secret_enc, last_step, recovery_hashes FROM user_totp WHERE user_id=$1 AND confirmed_at IS NOT NULL", [userId])).rows[0];
  if (!r) return true;
  const step = verifyTotp(openSecret(r.secret_enc), code, Date.now(), r.last_step === null ? null : Number(r.last_step));
  if (step !== null) {
    const u = await getPool().query("UPDATE user_totp SET last_step=$2 WHERE user_id=$1 AND (last_step IS NULL OR last_step<$2)", [userId, step]);   // atomic: a code works once
    return u.rowCount === 1;
  }
  if (/^[0-9a-f]{5}-?[0-9a-f]{5}$/i.test(code.trim())) {
    const h = hashRecovery(code);
    const u = await getPool().query("UPDATE user_totp SET recovery_hashes=array_remove(recovery_hashes,$2) WHERE user_id=$1 AND $2 = ANY(recovery_hashes)", [userId, h]);
    return u.rowCount === 1;
  }
  return false;
}
export async function hasTotp(userId: string) { return (await totpStatus(userId)).enabled; }

// ───────── Export my data ─────────
export async function exportData(p: Principal) {
  if ((await rateHit(`export:${p.userId}`, 3600)) > 5) throw new AppError(429, "rate_limited", "You can export a few times an hour. Try again later.");
  const data = await withTenantTx(p.workspaceId, async (tx) => {
    const q = async (sql: string) => (await tx.query(sql)).rows;
    return {
      documents: await q(`SELECT d.id, d.display_name, d.status, d.created_at, (SELECT json_agg(json_build_object('version', v.version_no, 'filename', v.original_filename, 'size_bytes', v.size_bytes, 'sha256', v.sha256, 'pages', v.page_count, 'status', v.status, 'uploaded', v.created_at) ORDER BY v.version_no) FROM document_versions v WHERE v.document_id=d.id AND v.status<>'rejected') AS versions FROM documents d WHERE d.deleted_at IS NULL AND d.current_version_id IS NOT NULL ORDER BY d.created_at`),
      conversations: await q(`SELECT c.id, c.title, c.created_at, (SELECT json_agg(json_build_object('role', m.role, 'content', m.content, 'outcome', m.outcome, 'at', m.created_at, 'citations', (SELECT coalesce(json_agg(json_build_object('ref', x.eid, 'document', x.doc_name, 'version', x.version_no, 'page', x.page_start, 'excerpt', x.excerpt)), '[]') FROM message_citations x WHERE x.message_id=m.id)) ORDER BY m.created_at) FROM messages m WHERE m.conversation_id=c.id) AS messages FROM conversations c ORDER BY c.created_at`),
      collections: await q("SELECT id, name, created_at FROM collections ORDER BY created_at"),
      activity: await q("SELECT kind, meta, created_at FROM audit_events ORDER BY id"),
    };
  });
  await recordActivity(p.workspaceId, "account.exported");
  return { exported_at: new Date().toISOString(), account: { email: p.email }, note: "Original files are not included here; download each from its document. Passwords, 2FA secrets and keys are never exported.", ...data };
}

// ───────── Delete account (right to erasure) ─────────
/** Verifies the password (and second factor), tombstones every document and queues each purge, erases conversations, then removes the login.
 *  Files are purged by the worker: objects deleted and their data keys destroyed (crypto-shredding). */
export async function deleteAccount(p: Principal, password: string, code?: string) {
  await confirmPassword(p.userId, password);
  if (await hasTotp(p.userId)) { if (!code || !(await checkSecondFactor(p.userId, code))) throw new AppError(422, "bad_code", "Enter a valid two-factor code to delete your account."); }
  const docs = await withTenantTx(p.workspaceId, async (tx) => {
    const ids = (await tx.query("SELECT id FROM documents WHERE deleted_at IS NULL")).rows.map((r) => r.id as string);
    for (const id of ids) {
      await tx.query("UPDATE documents SET deleted_at=now(), status='deleting', purge_state='pending', generation=generation+1 WHERE id=$1", [id]);
      await tx.query("SELECT queue_enqueue('purge',$1,$2,NULL,0)", [p.workspaceId, id]);
    }
    await tx.query("DELETE FROM conversations");                       // cascades messages, citations, feedback
    await tx.query("DELETE FROM document_summaries");
    await tx.query("DELETE FROM usage_events");
    await tx.query("DELETE FROM collections");                          // collection names are the user's own words
    await tx.query("INSERT INTO audit_events(workspace_id,kind,meta) VALUES ($1,'account.deleted',$2)", [p.workspaceId, JSON.stringify({ documents: ids.length })]);
    return ids.length;
  });
  await withControlTx(async (tx) => {
    await tx.query("UPDATE workspaces SET deleted_at=now() WHERE id=$1", [p.workspaceId]);
    await tx.query("DELETE FROM users WHERE id=$1", [p.userId]);       // cascades sessions, tickets, 2FA
  });
  thumbCache.dropWorkspace(p.workspaceId);
  return { ok: true, documentsQueuedForPurge: docs };
}
