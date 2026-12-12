export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/* The library is polled while documents are read. Its last answer is held in memory with its ETag; an unchanged list comes back as a
   bodiless 304 and the SAME object is returned, so React has nothing to re-render. Dropped whenever who is signed in may change. */
let library: { etag: string; body: unknown } | null = null;
/** Free hosting sleeps: a first request can come back 502/503/504 or fail to connect. Idempotent reads retry quietly and tell the UI. */
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const idempotent = method === "GET";
  if (!idempotent && path.startsWith("auth/") || path === "account/delete") library = null;
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    const held = idempotent && path === "documents" ? library : null;
    try { res = await fetch(`/api/v1/${path}`, { method, headers: body !== undefined ? { "content-type": "application/json" } : held ? { "if-none-match": held.etag } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: "same-origin" }); }
    catch { /* network */ }
    // offline is not a waking server: the offline banner explains it, and retrying for 15 s would only delay the message
    if (!res && typeof navigator !== "undefined" && navigator.onLine === false) throw new ApiError(0, "offline", "You're offline. Try again when your connection is back.");
    const waking = !res || res.status === 502 || res.status === 503 || res.status === 504;
    if (waking && idempotent && attempt < 4) { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("vl-waking", { detail: true })); await sleep(1500 * (attempt + 1)); continue; }
    if (typeof window !== "undefined" && res && !waking) window.dispatchEvent(new CustomEvent("vl-waking", { detail: false }));
    if (!res) throw new ApiError(0, "offline", "Can't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    if (res.status === 304 && held) return held.body as T;
    const j = await res.json().catch(() => ({}));
    // Only a dead session: a wrong password or a stale download ticket is also a 401 and must not sign anyone out.
    if (res.status === 401 && j?.error?.code === "unauthenticated" && typeof window !== "undefined") { library = null; window.dispatchEvent(new Event("vl-unauthenticated")); }
    if (!res.ok) throw new ApiError(res.status, j?.error?.code ?? "error", j?.error?.message ?? "Request failed", j?.error?.details);
    if (idempotent && path === "documents") { const etag = res.headers.get("etag"); library = etag ? { etag, body: j } : null; }
    return j as T;
  }
}
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const timeAgo = (iso: string) => { const s = (Date.now() - new Date(iso).getTime()) / 1000; if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return new Date(iso).toLocaleDateString(); };
