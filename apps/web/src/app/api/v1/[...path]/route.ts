import { NextRequest, NextResponse } from "next/server";

// Same-origin JSON control-plane proxy to the Express API. Never carries file bytes or the SSE stream.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;   // writing a summary reads the document with several model calls

import { matchRoute, UUID as U } from "@/lib/proxyRoutes";
/** Longer than the upstream timeout below, so the proxy answers rather than the platform cutting it off. */
export const maxDuration = 60;

const UPSTREAM = () => new URL(process.env.API_ORIGIN ?? "http://localhost:4000");
const APP_ORIGIN = () => process.env.APP_ORIGIN ?? "http://localhost:3000";

async function handle(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const segs = (await ctx.params).path;
  if (segs.some((s) => !s || s === "." || s === ".." || /[\\%\0]/.test(s))) return err(400, "bad_path");
  const path = segs.join("/");
  if (!matchRoute(path, req.method)) return err(404, "not_found");
  const mutating = req.method !== "GET";
  const origin = req.headers.get("origin");
  if (mutating && origin !== APP_ORIGIN()) return err(403, "bad_origin");   // CSRF defence in depth on top of SameSite=Lax
  let body: string | undefined;
  if (mutating && req.method !== "DELETE") {
    const raw = await req.text();
    if (raw.length > 65536) return err(413, "too_large");
    if (raw.length > 0) { if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return err(415, "json_only"); body = raw; }
  }
  const h = new Headers({ "x-proxy-secret": process.env.PROXY_SECRET ?? "", "x-proxy-origin": origin ?? APP_ORIGIN(), "x-request-id": crypto.randomUUID() });
  if (body !== undefined) h.set("content-type", "application/json");
  const m = /(?:^|;\s*)(vl_session=[A-Za-z0-9_-]+)/.exec(req.headers.get("cookie") ?? "");   // forward ONLY our session cookie
  if (m) h.set("cookie", m[1]!);
  const ua = req.headers.get("user-agent"); if (ua) h.set("user-agent", ua.slice(0, 200));   // so "Signed-in devices" can name the browser
  // conditional polling of the library only: the browser keeps nothing (no-store), the app passes back the ETag it holds in memory
  const inm = path === "documents" && !mutating ? req.headers.get("if-none-match") : null;
  if (inm) h.set("if-none-match", inm.slice(0, 200));
  // x-forwarded-for / x-real-ip are set by the Vercel edge (client-supplied values are overwritten there)
  const ip = (req.headers.get("x-real-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "unknown").trim();
  h.set("x-proxy-client-ip", ip.slice(0, 64));
  const vq = req.nextUrl.searchParams.get("versionId");
  const sq = req.nextUrl.searchParams.get("q");
  const qs = vq && new RegExp(`^${U}$`).test(vq) ? `?versionId=${vq}` : path === "search" && sq !== null ? `?q=${encodeURIComponent(sq.slice(0, 120))}` : "";
  let up: Response;
  // A free API host sleeps when idle and takes up to a minute to wake: giving up after a few seconds would fail a visitor's first action.
  const timeout = 57_000;
  try { up = await fetch(new URL(`/v1/${path}${qs}`, UPSTREAM()), { method: req.method, headers: h, body, redirect: "manual", signal: AbortSignal.timeout(timeout) }); }
  catch { return err(502, "upstream_unreachable"); }
  const out = new NextResponse(up.status === 304 ? null : await up.text(), { status: up.status });
  out.headers.set("content-type", up.headers.get("content-type") ?? "application/json");
  const etag = path === "documents" ? up.headers.get("etag") : null;
  if (etag) out.headers.set("etag", etag);
  out.headers.set("cache-control", "no-store");
  for (const c of up.headers.getSetCookie()) out.headers.append("set-cookie", c);   // each cookie separately — never comma-joined
  return out;
}
const err = (status: number, code: string) => NextResponse.json({ error: { code, message: code.replace(/_/g, " ") } }, { status, headers: { "cache-control": "no-store" } });
export { handle as GET, handle as POST, handle as PATCH, handle as DELETE };
