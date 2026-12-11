export class ApiError extends Error { constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Free hosting sleeps: a first request can come back 502/503/504 or fail to connect. Idempotent reads retry quietly and tell the UI. */
export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const idempotent = method === "GET";
  for (let attempt = 0; ; attempt++) {
    let res: Response | undefined;
    try { res = await fetch(`/api/v1/${path}`, { method, headers: body !== undefined ? { "content-type": "application/json" } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined, credentials: "same-origin" }); }
    catch { /* network */ }
    const waking = !res || res.status === 502 || res.status === 503 || res.status === 504;
    if (waking && idempotent && attempt < 4) { if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("vl-waking", { detail: true })); await sleep(1500 * (attempt + 1)); continue; }
    if (typeof window !== "undefined" && res && !waking) window.dispatchEvent(new CustomEvent("vl-waking", { detail: false }));
    if (!res) throw new ApiError(0, "offline", "Can't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, j?.error?.code ?? "error", j?.error?.message ?? "Request failed", j?.error?.details);
    return j as T;
  }
}
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const timeAgo = (iso: string) => { const s = (Date.now() - new Date(iso).getTime()) / 1000; if (s < 60) return "just now"; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`; return new Date(iso).toLocaleDateString(); };
