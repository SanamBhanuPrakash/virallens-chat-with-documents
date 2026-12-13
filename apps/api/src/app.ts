import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import * as core from "@virallens/core";
import { SESSION_COOKIE, ChangePasswordBody, TotpCodeBody, TotpDisableBody, DeleteAccountBody, SignupBody, LoginBody, ForgotPasswordBody, ResetPasswordBody, UploadIntentBody, CreateConversationBody, ChatBody, FeedbackBody, CollectionBody, PatchDocumentBody, RenameConversationBody, SummaryBody } from "@virallens/shared";

const { config, withTenantTx, AppError } = core;
const c = config();
const app = express();
// Render terminates TLS at exactly one proxy hop in front of the service; verify with scripts/verify-ingress.md before changing.
app.set("trust proxy", 1);
app.disable("x-powered-by");

type Req = Request & { rid: string; principal?: core.Principal };
app.use((req, res, next) => { (req as Req).rid = String(req.headers["x-request-id"] ?? randomUUID()).slice(0, 64); res.setHeader("x-request-id", (req as Req).rid); res.setHeader("X-Content-Type-Options", "nosniff"); res.setHeader("Cache-Control", "no-store"); next(); });

const wrap = (fn: (req: Req, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req as Req, res).catch(next);
const getIp = (req: Request) => String(req.headers["x-proxy-client-ip"] ?? req.ip ?? "unknown").slice(0, 64);

// ───────── Health (no secret) ─────────
app.get("/healthz", (_q, r) => void r.json({ ok: true }));
app.get("/readyz", wrap(async (_q, r) => {
  const rows = await core.getPool().query("SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1");
  const caps = await core.dbCaps();
  const schema = rows.rows[0]?.version?.match(/^\d+/)?.[0] ?? rows.rows[0]?.version;
  r.json({ ok: true, schema, pgvector: caps.pgvector, queue: (await core.getPool().query("SELECT * FROM queue_depth()")).rows });
}));

// ───────── Direct SSE (browser → Render). Authenticated ONLY by a one-time ticket in the Authorization header. ─────────
const sseCors = cors({ origin: (o, cb) => cb(null, o === c.WEB_ORIGIN), methods: ["POST", "OPTIONS"], allowedHeaders: ["Authorization", "Content-Type"], maxAge: 600 });
app.options("/v1/chat/stream", sseCors);
app.post("/v1/chat/stream", sseCors, express.json({ limit: "32kb" }), wrap(async (req, res) => {
  const origin = req.headers.origin;
  const bearer = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization ?? ""))?.[1];
  const body = ChatBody.safeParse(req.body);
  if (!origin || origin !== c.WEB_ORIGIN || !bearer || !body.success) throw new AppError(401, "unauthorized", "Invalid or missing stream ticket.");
  const principal = await core.redeemTicket(bearer, origin, body.data.conversationId);
  if (!principal) throw new AppError(401, "ticket_invalid", "Stream ticket is invalid, expired or already used.");
  res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const ac = new AbortController();
  res.on("close", () => { if (!res.writableEnded) ac.abort(); });
  const emit = (event: string, data: unknown) => { if (!res.writableEnded && !ac.signal.aborted) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const hb = setInterval(() => { if (!res.writableEnded) res.write(`: heartbeat\n\n`); }, 15_000);
  try { await core.runChat(principal, body.data, emit, ac.signal); }
  catch (e: any) {
    if (!ac.signal.aborted) {
      const known = e instanceof AppError ? { code: e.code, message: e.message } : e instanceof core.LlmError ? { code: e.code, message: e.code === "provider_not_configured" ? "The AI provider is not configured on the server." : e.code === "provider_quota_exhausted" ? "The AI provider's quota is used up for now. Try again later." : "The AI provider failed. Try again." } : { code: "internal", message: "Something went wrong. Try again." };
      if (!(e instanceof AppError) && !(e instanceof core.LlmError)) console.error(JSON.stringify({ level: "error", rid: req.rid, msg: String(e?.message).slice(0, 200) }));
      emit("error", known);
    }
  } finally { clearInterval(hb); if (!res.writableEnded) res.end(); }
}));

// ───────── Authorised file download (browser → API). One-time 60 s ticket; bytes are decrypted in memory and never touch a public URL. ─────────
const fileCors = cors({ origin: (o, cb) => cb(null, o === c.WEB_ORIGIN), methods: ["GET", "OPTIONS"], maxAge: 600 });
app.options("/v1/files/:token", fileCors);
app.get("/v1/files/:token", fileCors, wrap(async (req, res) => {
  const origin = req.headers.origin;
  const token = /^[A-Za-z0-9_-]{20,100}$/.exec(String(req.params.token))?.[0];
  if (!origin || origin !== c.WEB_ORIGIN || !token) throw new AppError(401, "unauthorized", "Invalid download ticket.");
  const f = await core.redeemFileTicket(token, origin);
  if (!f) throw new AppError(401, "ticket_invalid", "Download ticket is invalid, expired or already used.");
  res.status(200).set({ "Content-Type": f.mime, "Content-Length": String(f.bytes.length), "Content-Security-Policy": "sandbox; default-src 'none'", "Cross-Origin-Resource-Policy": "same-site" });
  res.end(f.bytes);
}));

// ───────── Upload target for STORAGE_DRIVER=database (browser → API, instead of a presigned S3 PUT). The signed token binds one
// key, one length and one SHA-256, and expires in minutes. File bytes still never pass through the web app. ─────────
if (c.STORAGE_DRIVER === "database") {
  const upCors = cors({ origin: (o, cb) => cb(null, o === c.WEB_ORIGIN), methods: ["PUT", "OPTIONS"], allowedHeaders: ["Content-Type", "x-amz-checksum-sha256"], maxAge: 600 });
  app.options("/v1/uploads/:token", upCors);
  app.put("/v1/uploads/:token", upCors,
    // refuse before reading any body, then hand over to the body parser
    (req: Request, _res: Response, next: NextFunction) => {
      (async () => {
        if (req.headers.origin !== c.WEB_ORIGIN) throw new AppError(403, "forbidden", "Upload not allowed.");
        if ((await core.rateHit(`blob:ip:${getIp(req)}`, 3600)) > 300) throw new AppError(429, "rate_limited", "Too many uploads. Try again later.");
      })().then(() => next(), next);
    },
    express.raw({ type: () => true, limit: c.MAX_UPLOAD_BYTES }),
    wrap(async (req, res) => {
      const r = await core.store.acceptUpload(String(req.params.token), Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
      if (r === "denied") throw new AppError(403, "forbidden", "This upload link is invalid or has expired.");
      if (r === "mismatch") throw new AppError(422, "checksum_mismatch", "Uploaded bytes did not match what was declared.");
      res.status(200).end();
    }));
}

// The embedded worker sleeps while idle: wake it after any change that may have queued work (upload, retry, delete).
if (c.ENABLE_EMBEDDED_WORKER) app.use("/v1", (req, res, next) => { if (req.method !== "GET" && req.method !== "OPTIONS") res.on("finish", () => core.wakeWorker()); next(); });

// ───────── JSON control plane: only via the Next.js proxy ─────────
const secret = Buffer.from(c.PROXY_SECRET);
app.use("/v1", (req, res, next) => {
  const got = Buffer.from(String(req.headers["x-proxy-secret"] ?? ""));
  if (got.length !== secret.length || !timingSafeEqual(got, secret)) return void res.status(403).json({ error: { code: "forbidden", message: "Direct access is not allowed." } });
  next();
});
app.use(express.json({ limit: "64kb" }));

const COOKIE = (v: string, maxAge: number) => `${SESSION_COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${c.COOKIE_SECURE ? "; Secure" : ""}`;
const readCookie = (req: Request) => /(?:^|;\s*)vl_session=([A-Za-z0-9_-]+)/.exec(String(req.headers.cookie ?? ""))?.[1];
async function auth(request: Request, _res: Response, next: NextFunction) {
  const req = request as Req;
  try {
    const t = readCookie(req); const p = t ? await core.principalFromToken(t) : null;
    if (!p) throw new AppError(401, "unauthenticated", "Please sign in.");
    req.principal = p; next();
  } catch (e) { next(e); }
}
const P = (req: Req) => req.principal!;
const uuid = z.string().uuid();
const idParam = (v: unknown) => uuid.parse(v);

app.post("/v1/auth/signup", wrap(async (req, res) => {
  const body = SignupBody.parse(req.body);
  if ((await core.rateHit(`auth:ip:${getIp(req)}`, 900)) > 30 || (await core.rateHit(`signup:ip:${getIp(req)}`, 3600)) > c.SIGNUP_PER_HOUR_PER_IP) throw new AppError(429, "rate_limited", "Too many sign-ups from your network. Try again within an hour.");
  const r = await core.signup(body.email, body.password, String(req.headers["user-agent"] ?? ""));
  if (r === "exists") throw new AppError(409, "email_in_use", "An account with this email already exists.");
  res.setHeader("Set-Cookie", COOKIE(r.token, 14 * 86400));
  res.status(201).json({ user: { email: r.principal.email } });
}));
app.post("/v1/auth/login", wrap(async (req, res) => {
  const body = LoginBody.parse(req.body);
  if ((await core.rateHit(`login:${getIp(req)}:${body.email}`, 900)) > 10 || (await core.rateHit(`auth:ip:${getIp(req)}`, 900)) > 30) throw new AppError(429, "rate_limited", "Too many attempts. Try again later.");
  const r = await core.login(body.email, body.password, String(req.headers["user-agent"] ?? ""), async (uid) => {
    if (!(await core.hasTotp(uid))) return "ok";
    if (!body.code) return "needs_2fa";
    return (await core.checkSecondFactor(uid, body.code)) ? "ok" : "bad_2fa";
  });
  if (!r) throw new AppError(401, "invalid_credentials", "Email or password is incorrect.");
  if ("second" in r) { if (r.second === "needs_2fa") return void res.status(401).json({ error: { code: "needs_2fa", message: "Enter the 6-digit code from your authenticator app." } }); throw new AppError(401, "bad_2fa", "That code is not right or was already used."); }
  res.setHeader("Set-Cookie", COOKIE(r.token, 14 * 86400));
  res.json({ user: { email: r.principal.email } });
}));
app.post("/v1/auth/password/forgot", wrap(async (req, res) => {
  const body = ForgotPasswordBody.parse(req.body);
  const [emailHits, ipHits] = await Promise.all([
    core.rateHit(`pwforgot:email:${body.email}`, 3600),
    core.rateHit(`pwforgot:ip:${getIp(req)}`, 3600),
  ]);
  if (emailHits > 3 || ipHits > 10) throw new AppError(429, "rate_limited", "Too many reset requests. Try again later.");
  const deliver = await core.preparePasswordReset(body.email);
  res.json({ ok: true, message: "If an account exists, we've sent a link." });
  if (deliver) void deliver().catch((e) => console.error(JSON.stringify({ level: "error", rid: req.rid, msg: "password reset email failed", code: String((e as any)?.code ?? (e as any)?.name ?? "error").slice(0, 64) })));
}));
app.post("/v1/auth/password/reset", wrap(async (req, res) => {
  const body = ResetPasswordBody.parse(req.body);
  if ((await core.rateHit(`pwreset:ip:${getIp(req)}`, 900)) > 10) throw new AppError(429, "rate_limited", "Too many attempts. Try again later.");
  res.json(await core.resetPassword(body.token, body.password));
}));
app.post("/v1/auth/logout", auth, wrap(async (req, res) => { await core.revokeSession(P(req).sessionId, P(req).userId); res.setHeader("Set-Cookie", COOKIE("", 0)); res.json({ ok: true }); }));
// Account security: 2FA, password, sessions, activity, export, erasure
app.get("/v1/account/security", auth, wrap(async (req, res) => res.json({ twoFactor: await core.totpStatus(P(req).userId), encryptionAtRest: core.encryptionEnabled(), sessions: await core.listSessions(P(req).userId), currentSession: P(req).sessionId })));
app.post("/v1/account/password", auth, wrap(async (req, res) => { const b = ChangePasswordBody.parse(req.body); res.json(await core.changePassword(P(req), b.current, b.next)); }));
app.post("/v1/account/sessions/revoke-others", auth, wrap(async (req, res) => res.json(await core.revokeOtherSessions(P(req)))));
app.post("/v1/account/2fa/begin", auth, wrap(async (req, res) => res.json(await core.totpBegin(P(req)))));
app.post("/v1/account/2fa/confirm", auth, wrap(async (req, res) => res.json(await core.totpConfirm(P(req), TotpCodeBody.parse(req.body).code))));
app.post("/v1/account/2fa/disable", auth, wrap(async (req, res) => { const b = TotpDisableBody.parse(req.body); res.json(await core.totpDisable(P(req), b.password, b.code)); }));
app.get("/v1/account/activity", auth, wrap(async (req, res) => res.json({ events: await core.activity(P(req)) })));
app.get("/v1/account/export", auth, wrap(async (req, res) => { const d = await core.exportData(P(req)); res.setHeader("Content-Disposition", 'attachment; filename="virallens-export.json"'); res.json(d); }));
app.post("/v1/account/delete", auth, wrap(async (req, res) => { const b = DeleteAccountBody.parse(req.body); const r = await core.deleteAccount(P(req), b.password, b.code); res.setHeader("Set-Cookie", COOKIE("", 0)); res.json(r); }));
app.get("/v1/auth/me", auth, wrap(async (req, res) => res.json({ user: { email: P(req).email }, sessionId: P(req).sessionId })));
app.get("/v1/auth/sessions", auth, wrap(async (req, res) => res.json({ sessions: await core.listSessions(P(req).userId), current: P(req).sessionId })));
app.delete("/v1/auth/sessions/:id", auth, wrap(async (req, res) => { await core.revokeSession(idParam(req.params.id), P(req).userId); res.json({ ok: true }); }));

// Documents
// Polling: send the last ETag back in If-None-Match and an unchanged library is a bodiless 304.
app.get("/v1/documents", auth, wrap(async (req, res) => {
  const r = await core.listDocumentsTagged(P(req), String(req.headers["if-none-match"] ?? ""));
  if (r.etag) res.setHeader("ETag", r.etag);
  if (!r.documents) return void res.status(304).end();
  res.json({ documents: r.documents });
}));
app.post("/v1/documents/upload-intent", auth, wrap(async (req, res) => res.json(await core.createUploadIntent(P(req), UploadIntentBody.parse(req.body)))));
app.post("/v1/documents/:id/versions/:vid/finalize", auth, wrap(async (req, res) => res.json(await core.finalizeVersion(P(req), idParam(req.params.id), idParam(req.params.vid)))));
app.post("/v1/documents/:id/retry", auth, wrap(async (req, res) => res.json(await core.retryDocument(P(req), idParam(req.params.id)))));
app.get("/v1/documents/:id/summary", auth, wrap(async (req, res) => res.json(await core.getSummary(P(req), idParam(req.params.id)))));
app.post("/v1/documents/:id/summary", auth, wrap(async (req, res) => res.json(await core.createSummary(P(req), idParam(req.params.id), SummaryBody.parse(req.body ?? {})))));
app.get("/v1/documents/:id", auth, wrap(async (req, res) => res.json(await core.getDocument(P(req), idParam(req.params.id)))));
app.get("/v1/documents/:id/source-url", auth, wrap(async (req, res) => res.json(await core.sourceUrl(P(req), idParam(req.params.id), req.query.versionId ? idParam(req.query.versionId) : undefined))));
app.get("/v1/documents/:id/versions/:vid/pages/:n", auth, wrap(async (req, res) => {
  const pg = await core.getPageText(P(req), idParam(req.params.id), idParam(req.params.vid), z.coerce.number().int().positive().parse(req.params.n));
  if (!pg) throw new AppError(404, "not_found", "Page not found."); res.json(pg);
}));
// Bulk operations (one request, many documents; each is authorised and tombstoned independently)
const BulkIds = z.object({ ids: z.array(z.string().uuid()).min(1).max(100) });
// A foreign-key check bypasses row-level security, so a collection id must be proven visible to THIS workspace before it is referenced.
const OWN_COLLECTION = "($2::uuid IS NULL OR EXISTS (SELECT 1 FROM collections c WHERE c.id=$2::uuid))";
app.post("/v1/documents/bulk-delete", auth, wrap(async (req, res) => {
  const { ids } = BulkIds.parse(req.body); let deleted = 0;
  for (const id of [...new Set(ids)]) { try { const r = await core.deleteDocument(P(req), id); if (r.status !== "already_deleted") deleted++; } catch (e) { if (!(e instanceof AppError && e.status === 404)) throw e; } }
  res.json({ deleted });
}));
app.post("/v1/documents/bulk-collection", auth, wrap(async (req, res) => {
  const b = BulkIds.extend({ collectionId: z.string().uuid().nullable() }).parse(req.body);
  const n = await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query(`UPDATE documents SET collection_id=$2::uuid WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND ${OWN_COLLECTION}`, [b.ids, b.collectionId])).rowCount);
  res.json({ updated: n });
}));
app.patch("/v1/documents/:id", auth, wrap(async (req, res) => {
  const b = PatchDocumentBody.parse(req.body);
  await withTenantTx(P(req).workspaceId, async (tx) => { const r = await tx.query(`UPDATE documents SET collection_id=$2::uuid WHERE id=$1 AND deleted_at IS NULL AND ${OWN_COLLECTION}`, [idParam(req.params.id), b.collectionId]); if (!r.rowCount) throw new AppError(404, "not_found", "Document or collection not found."); });
  res.json({ ok: true });
}));
app.delete("/v1/documents/:id", auth, wrap(async (req, res) => res.json(await core.deleteDocument(P(req), idParam(req.params.id)))));

// Search inside documents (names + contents)
app.get("/v1/search", auth, wrap(async (req, res) => {
  if ((await core.rateHit(`search:${P(req).userId}`, 60)) > 90) throw new AppError(429, "rate_limited", "Too many searches. Slow down a little.");
  const q = z.string().max(120).parse(String(req.query.q ?? ""));
  res.json(await withTenantTx(P(req).workspaceId, (tx) => core.searchContents(tx, q)));
}));

// Collections
// counts what the library shows: an upload that was started and never finished is not a document
app.get("/v1/collections", auth, wrap(async (req, res) => res.json({ collections: await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("SELECT c.id, c.name, (SELECT count(*) FROM documents d WHERE d.collection_id=c.id AND d.deleted_at IS NULL AND d.current_version_id IS NOT NULL)::int AS documents FROM collections c ORDER BY c.created_at")).rows) })));
app.patch("/v1/collections/:id", auth, wrap(async (req, res) => {
  const b = CollectionBody.parse(req.body);
  const r = await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("UPDATE collections SET name=$2 WHERE id=$1 RETURNING id,name", [idParam(req.params.id), b.name])).rows[0]);
  if (!r) throw new AppError(404, "not_found", "Folder not found.");
  res.json(r);
}));
app.post("/v1/collections", auth, wrap(async (req, res) => { const b = CollectionBody.parse(req.body); res.status(201).json(await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("INSERT INTO collections(workspace_id,name) VALUES ($1,$2) RETURNING id,name", [P(req).workspaceId, b.name])).rows[0])); }));
app.delete("/v1/collections/:id", auth, wrap(async (req, res) => { await withTenantTx(P(req).workspaceId, (tx) => tx.query("DELETE FROM collections WHERE id=$1", [idParam(req.params.id)])); res.json({ ok: true }); }));

// Conversations
app.get("/v1/conversations", auth, wrap(async (req, res) => res.json({ conversations: await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("SELECT id,title,scope,updated_at FROM conversations ORDER BY updated_at DESC LIMIT 100")).rows) })));
app.post("/v1/conversations", auth, wrap(async (req, res) => {
  const b = CreateConversationBody.parse(req.body ?? {});
  res.status(201).json(await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("INSERT INTO conversations(workspace_id,scope) VALUES ($1,$2) RETURNING id,title,scope,updated_at", [P(req).workspaceId, JSON.stringify(b.scope ?? { type: "all" })])).rows[0]));
}));
app.get("/v1/conversations/:id", auth, wrap(async (req, res) => {
  const id = idParam(req.params.id);
  res.json(await withTenantTx(P(req).workspaceId, async (tx) => {
    const conv = (await tx.query("SELECT id,title,scope FROM conversations WHERE id=$1", [id])).rows[0];
    if (!conv) throw new AppError(404, "not_found", "Conversation not found.");
    const messages = (await tx.query("SELECT id,role,content,outcome,created_at, redacted_at IS NOT NULL AS redacted, report, followups FROM messages WHERE conversation_id=$1 ORDER BY created_at, role DESC", [id])).rows;
    const cites = (await tx.query(
      `SELECT mc.message_id, mc.eid, mc.document_id, mc.version_id, mc.doc_name, mc.version_no, mc.page_start, mc.page_end, mc.excerpt, mc.bbox, mc.highlight,
              (d.current_version_id = mc.version_id) AS is_current
         FROM message_citations mc JOIN documents d ON d.id=mc.document_id WHERE mc.message_id = ANY($1::uuid[])`, [messages.map((m) => m.id)])).rows;
    return { conversation: conv, messages: messages.map(({ report, followups, ...m }) => ({ ...m, ...(m.role === "assistant" ? { report, followups } : {}), citations: cites.filter((x) => x.message_id === m.id) })) };
  }));
}));
app.patch("/v1/conversations/:id", auth, wrap(async (req, res) => { const b = RenameConversationBody.parse(req.body); res.json(await core.renameConversation(P(req), idParam(req.params.id), b.title)); }));
app.get("/v1/conversations/:id/export", auth, wrap(async (req, res) => res.json(await core.exportConversation(P(req), idParam(req.params.id)))));
app.delete("/v1/conversations/:id", auth, wrap(async (req, res) => { await withTenantTx(P(req).workspaceId, (tx) => tx.query("DELETE FROM conversations WHERE id=$1", [idParam(req.params.id)])); res.json({ ok: true }); }));
app.post("/v1/conversations/:id/ticket", auth, wrap(async (req, res) => {
  const id = idParam(req.params.id);
  const origin = String(req.headers["x-proxy-origin"] ?? "");
  if (origin !== c.WEB_ORIGIN) throw new AppError(403, "bad_origin", "Origin not allowed.");
  const ok = await withTenantTx(P(req).workspaceId, async (tx) => (await tx.query("SELECT 1 FROM conversations WHERE id=$1", [id])).rowCount);
  if (!ok) throw new AppError(404, "not_found", "Conversation not found.");
  if ((await core.rateHit(`ticket:${P(req).userId}`, 60)) > 20) throw new AppError(429, "rate_limited", "Too many requests.");
  res.json({ ticket: await core.mintTicket(P(req), id, origin), expiresInSeconds: 30 });
}));
app.post("/v1/messages/:id/feedback", auth, wrap(async (req, res) => {
  const b = FeedbackBody.parse(req.body);
  await withTenantTx(P(req).workspaceId, async (tx) => {
    const m = await tx.query("SELECT 1 FROM messages WHERE id=$1 AND role='assistant'", [idParam(req.params.id)]);
    if (!m.rowCount) throw new AppError(404, "not_found", "Message not found.");
    await tx.query("INSERT INTO answer_feedback(workspace_id,message_id,rating) VALUES ($1,$2,$3) ON CONFLICT (message_id) DO UPDATE SET rating=$3", [P(req).workspaceId, req.params.id, b.rating]);
  });
  res.json({ ok: true });
}));
app.get("/v1/usage", auth, wrap(async (req, res) => {
  const u = await withTenantTx(P(req).workspaceId, async (tx) => ({
    docs: Number((await tx.query("SELECT count(*) n FROM documents WHERE deleted_at IS NULL AND current_version_id IS NOT NULL")).rows[0].n),
    bytes: Number((await tx.query("SELECT coalesce(sum(size_bytes),0) n FROM document_versions WHERE status IN ('stored','processing','ready','ready_with_warnings','superseded')")).rows[0].n),
    chats24h: Number((await tx.query("SELECT count(*) n FROM usage_events WHERE kind='chat' AND created_at > now()-interval '1 day'")).rows[0].n),
    ocr24h: Number((await tx.query("SELECT coalesce(sum(units),0) n FROM usage_events WHERE kind='ocr_page' AND created_at > now()-interval '1 day'")).rows[0].n),
    summaries24h: Number((await tx.query("SELECT count(*) n FROM usage_events WHERE kind='summary' AND created_at > now()-interval '1 day'")).rows[0].n),
  }));
  const ws = (await core.getPool().query("SELECT max_docs, max_storage_bytes FROM workspaces WHERE id=$1", [P(req).workspaceId])).rows[0];
  res.json({ ...u, limits: { docs: ws.max_docs, bytes: Number(ws.max_storage_bytes), chatsPerDay: c.DAILY_CHAT_LIMIT, uploadsPerDay: c.DAILY_UPLOAD_LIMIT, maxUploadBytes: c.MAX_UPLOAD_BYTES, ocrPagesPerDocument: c.OCR_MAX_PAGES },
    ai: { llm: c.LLM_PROVIDER, embeddings: c.EMBEDDING_PROVIDER, devMode: c.LLM_PROVIDER === "mock" || c.EMBEDDING_PROVIDER === "local", llmMock: c.LLM_PROVIDER === "mock", embeddingsLocal: c.EMBEDDING_PROVIDER === "local", ocr: c.OCR_PROVIDER } });
}));

// ───────── Errors ─────────
app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
  const rid = (req as Req).rid;
  if (res.headersSent) return void res.end();
  if (err?.code === "auth_busy") return void res.status(503).set("Retry-After", "3").json({ error: { code: "busy", message: "The server is busy signing people in. Try again in a few seconds." }, requestId: rid });
  if (err instanceof AppError) return void res.status(err.status).json({ error: { code: err.code, message: err.message, ...(err.extra ? { details: err.extra } : {}) }, requestId: rid });
  if (err instanceof ZodError) return void res.status(400).json({ error: { code: "invalid_request", message: err.issues[0]?.message ?? "Invalid request", path: err.issues[0]?.path.join(".") }, requestId: rid });
  if (err?.type === "entity.too.large") return void res.status(413).json({ error: { code: "too_large", message: "Request too large." }, requestId: rid });
  if (err?.type === "entity.parse.failed") return void res.status(400).json({ error: { code: "invalid_json", message: "Malformed JSON." }, requestId: rid });
  console.error(JSON.stringify({ level: "error", rid, msg: String(err?.message).slice(0, 300) }));
  res.status(500).json({ error: { code: "internal", message: "Something went wrong." }, requestId: rid });
});

export { app };
