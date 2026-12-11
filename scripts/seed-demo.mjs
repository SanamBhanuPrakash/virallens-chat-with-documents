// Creates (or logs into) a LOCAL demo account and uploads the synthetic sample documents, so a reviewer can open the app and ask immediately.
// Local development only: the credentials below are for a throwaway account on your own machine, not a secret.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const API = process.env.API ?? "http://localhost:4000", SECRET = process.env.PROXY_SECRET ?? "dev-proxy-secret-change-me-32-chars-min", ORIGIN = "http://localhost:3000";
export const DEMO = { email: "demo@example.com", password: "Demo-Local-2026!" };
let cookie = "";
const call = async (m, p, b) => { const r = await fetch(API + p, { method: m, headers: { "content-type": "application/json", "x-proxy-secret": SECRET, "x-proxy-origin": ORIGIN, "x-proxy-client-ip": "127.0.0.1", ...(cookie ? { cookie } : {}) }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.getSetCookie()[0]; if (sc) cookie = sc.split(";")[0]; return { status: r.status, body: await r.json().catch(() => ({})) }; };
let r = await call("POST", "/v1/auth/signup", DEMO);
if (r.status === 409) r = await call("POST", "/v1/auth/login", DEMO);
if (![200, 201].includes(r.status)) { console.error("could not sign in:", r.status, JSON.stringify(r.body)); process.exit(1); }
const have = new Set(((await call("GET", "/v1/documents")).body.documents ?? []).map((d) => d.display_name));
const files = [["msa.pdf", "Master Services Agreement.pdf"], ["report.pdf", "Annual Report 2024.pdf"], ["notes.txt", "Travel Policy.txt"], ["hostile.pdf", "Vendor Checklist (hidden text test).pdf"], ["scan.pdf", "Scanned Lease Addendum.pdf"]];
for (const [f, name] of files) {
  if (have.has(name)) { console.log("already there:", name); continue; }
  const bytes = readFileSync(`fixtures/${f}`);
  const it = await call("POST", "/v1/documents/upload-intent", { filename: name, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), mode: "new" });
  if (!it.body.upload) { console.error("intent failed for", name, JSON.stringify(it.body)); continue; }
  await fetch(it.body.upload.url, { method: "PUT", headers: it.body.upload.headers, body: bytes });
  await call("POST", `/v1/documents/${it.body.documentId}/versions/${it.body.versionId}/finalize`);
  for (let i = 0; i < 120; i++) { const d = await call("GET", `/v1/documents/${it.body.documentId}`); const v = d.body.versions?.[0]; if (v && ["ready", "ready_with_warnings", "failed"].includes(v.status)) { console.log(`${v.status.padEnd(20)} ${name}${v.error_code ? "  (" + v.error_code + ")" : ""}`); break; } await new Promise((r) => setTimeout(r, 700)); }
}
console.log(`\nLogin: ${DEMO.email} / ${DEMO.password}`);
