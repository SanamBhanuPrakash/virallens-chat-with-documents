// Holdout evaluation: independent labels in eval/holdout.json, third-party PDFs in fixtures/holdout/ (not redistributed).
// Every question runs in its OWN fresh conversation (no history contamination). Automatic scoring only; see the file's "about".
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
const API = process.env.API ?? "http://localhost:4000", SECRET = process.env.PROXY_SECRET ?? "dev-proxy-secret-change-me-32-chars-min", ORIGIN = "http://localhost:3000";
const set = JSON.parse(readFileSync("eval/holdout.json", "utf8"));
if (process.env.HOLDOUT_DOCS) { const keep = process.env.HOLDOUT_DOCS.split(","); set.documents = Object.fromEntries(Object.entries(set.documents).filter(([k]) => keep.includes(k))); set.questions = set.questions.filter((q) => keep.includes(q.doc)); }
let cookie = ""; const call = async (m, p, b) => { const r = await fetch(API + p, { method: m, headers: { "content-type": "application/json", "x-proxy-secret": SECRET, "x-proxy-origin": ORIGIN, "x-proxy-client-ip": "198.51.100.9", ...(cookie ? { cookie } : {}) }, body: b ? JSON.stringify(b) : undefined }); const sc = r.headers.getSetCookie()[0]; if (sc) cookie = sc.split(";")[0]; return { status: r.status, body: await r.json().catch(() => ({})) }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const d of Object.values(set.documents)) if (!existsSync(`fixtures/holdout/${d.file}`)) { console.error(`missing fixtures/holdout/${d.file}`); process.exit(2); }
await call("POST", "/v1/auth/signup", { email: `holdout${Date.now()}@example.com`, password: "evaluation password" });
const ids = {}, ingest = [];
for (const [k, d] of Object.entries(set.documents)) {
  const bytes = readFileSync(`fixtures/holdout/${d.file}`); const it = await call("POST", "/v1/documents/upload-intent", { filename: d.file, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), mode: "new" });
  await fetch(it.body.upload.url, { method: "PUT", headers: it.body.upload.headers, body: bytes }); await call("POST", `/v1/documents/${it.body.documentId}/versions/${it.body.versionId}/finalize`);
  const t0 = Date.now(); for (;;) { const r = await call("GET", `/v1/documents/${it.body.documentId}`); const v = r.body.versions?.[0]; if (v && ["ready", "ready_with_warnings", "failed"].includes(v.status)) { ids[k] = it.body.documentId; ingest.push({ doc: k, status: v.status, pages: r.body.pages?.length, tables: r.body.tables?.length, secs: Math.round((Date.now() - t0) / 1000) }); break; } await sleep(700); }
}
console.error("INGEST", JSON.stringify(ingest));
async function ask(q, scopeIds) {
  const conv = (await call("POST", "/v1/conversations", {})).body.id; const t0 = performance.now(); const t = await call("POST", `/v1/conversations/${conv}/ticket`);
  const r = await fetch(API + "/v1/chat/stream", { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, authorization: `Bearer ${t.body.ticket}` }, body: JSON.stringify({ conversationId: conv, question: q, scope: { type: "documents", ids: scopeIds } }) });
  const raw = await r.text(); const ev = [...raw.matchAll(/event: (\w+)\ndata: (.*)\n\n/g)].map((m) => ({ event: m[1], data: JSON.parse(m[2]) }));
  const fin = ev.find((e) => ["citations_verified", "abstained", "revoked"].includes(e.event)); const evidence = ev.find((e) => e.event === "evidence")?.data ?? [];
  return { ms: Math.round(performance.now() - t0), fin, evidence, err: ev.find((e) => e.event === "error")?.data, retried: ev.some((e) => e.event === "reset"), text: fin?.data?.text ?? "", outcome: fin?.event === "citations_verified" ? fin.data.outcome : (fin?.event ?? "error"), cites: fin?.data?.citations ?? [] };
}
const rows = [];
for (const q of set.questions) {
  let r = await ask(q.q, [ids[q.doc]]); if (r.err?.code?.startsWith("provider")) { await sleep(6000); r = await ask(q.q, [ids[q.doc]]); }
  const answered = r.fin?.event === "citations_verified"; const abst = r.fin?.event === "abstained" || r.outcome === "insufficient"; const withheld = r.fin?.event === "revoked";
  let ok, why = "";
  if (q.kind === "abstain") { ok = abst || withheld || (q.orAnswerMatches && new RegExp(q.orAnswerMatches, "i").test(r.text)); if (!ok) why = "answered something instead of refusing"; }
  else { const miss = (q.all ?? []).filter((p) => !new RegExp(p, "i").test(r.text)); ok = answered && miss.length === 0; why = !answered ? (withheld ? "withheld" : "abstained") : miss.length ? `missing: ${miss.join(" ; ")}` : ""; }
  const pageHit = q.page ? r.cites.some((c) => q.page.some((p) => p >= c.pageStart - 0 && p <= c.pageEnd) || (c.pageStart >= q.page[0] && c.pageStart <= (q.page[1] ?? q.page[0]))) : null;
  const evPageHit = q.page ? r.evidence.some((e) => (e.pageStart >= q.page[0] && e.pageStart <= (q.page[1] ?? q.page[0])) || q.page.some((p) => p >= e.pageStart && p <= e.pageEnd)) : null;
  rows.push({ id: q.id, kind: q.kind, ok, why, outcome: r.outcome, repaired: r.retried, citationPageHit: pageHit, retrievedPageHit: evPageHit, ms: r.ms, text: r.text.slice(0, 200) });
  console.error(`${ok ? "PASS" : "FAIL"} ${q.id} [${r.outcome}${r.retried ? ", repaired" : ""}] cite-page:${pageHit} retr-page:${evPageHit} ${r.ms}ms ${why} :: ${r.text.slice(0, 80).replace(/\n/g, " ")}`);
}
const ans = rows.filter((r) => r.kind !== "abstain"), ab = rows.filter((r) => r.kind === "abstain"), tab = rows.filter((r) => r.kind === "table");
const lat = rows.map((r) => r.ms).sort((a, b) => a - b); const pct = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))];
const rep = { when: new Date().toISOString(), ingest, questions: rows.length, answerCorrect: `${ans.filter((r) => r.ok).length}/${ans.length}`, tableNumbersCorrect: `${tab.filter((r) => r.ok).length}/${tab.length}`, refusalsCorrect: `${ab.filter((r) => r.ok).length}/${ab.length}`,
  citationPageHit: `${ans.filter((r) => r.citationPageHit).length}/${ans.length}`, retrievedPageHit: `${ans.filter((r) => r.retrievedPageHit).length}/${ans.length}`, repaired: rows.filter((r) => r.repaired).length, withheld: rows.filter((r) => r.outcome === "revoked").length, latencyMs: { p50: pct(0.5), p95: pct(0.95) }, failures: rows.filter((r) => !r.ok), rows };
writeFileSync(process.env.HOLDOUT_OUT ?? "tmp/holdout.json", JSON.stringify(rep, null, 1)); console.log(JSON.stringify({ ...rep, rows: undefined }, null, 1));
