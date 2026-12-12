"use client";
import { SecurityPanel } from "./Security";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, fmtBytes, timeAgo } from "@/lib/api";
import { downloadOriginal } from "@/lib/download";
import { ERR_TEXT, type Doc } from "@/lib/types";
import { ACCEPT, type Collision } from "@/lib/upload";

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const titleId = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-labelledby={titleId} style={wide ? { maxWidth: "min(860px, calc(100vw - 24px))" } : undefined}>
    {open && <div className="p-5 max-h-[85dvh] overflow-y-auto"><div className="flex items-start justify-between gap-4"><h2 id={titleId} className="text-xl font-semibold min-w-0 [overflow-wrap:anywhere]">{title}</h2><button className="btn btn-ghost btn-sm shrink-0" onClick={onClose} aria-label="Close dialog">Close</button></div><div className="mt-3">{children}</div></div>}
  </dialog>;
}

export function CollisionDialog({ name, conflicts, onChoose }: { name: string; conflicts: Collision[]; onChoose: (c: { replace: Collision } | "separate" | "cancel") => void }) {
  const [pick, setPick] = useState<string | null>(conflicts.length === 1 ? conflicts[0]!.documentId : null);
  const target = conflicts.find((c) => c.documentId === pick);
  return <Modal open onClose={() => onChoose("cancel")} title="This name is already in your library">
    <p>A document named <strong className="break-words">“{name}”</strong> already exists. Replace as v{(target?.versionNo ?? conflicts[0]!.versionNo) + 1} (immediately supersedes the current version) or upload as a separate document?</p>
    {conflicts.length > 1 && <fieldset className="mt-3 space-y-1.5"><legend className="text-sm font-medium">Several documents have this name. Choose the one to replace.</legend>
      {conflicts.map((c) => <label key={c.documentId} className="flex items-center gap-2 text-sm"><input type="radio" name="target" checked={pick === c.documentId} onChange={() => setPick(c.documentId)} className="accent-[var(--color-verdigris)]" />Version {c.versionNo}, status {c.status.replace(/_/g, " ")}</label>)}</fieldset>}
    <p className="mt-3 text-sm text-ink-2">Once the new file is accepted, answers use only the new version. The old version stays in the history but is never used for answers.</p>
    <div className="mt-5 flex flex-wrap gap-2 justify-end">
      <button className="btn" onClick={() => onChoose("cancel")}>Cancel</button><button className="btn" onClick={() => onChoose("separate")}>Upload as separate document</button>
      <button className="btn btn-primary" disabled={!target} onClick={() => target && onChoose({ replace: target })}>{target ? `Replace as v${target.versionNo + 1}` : "Choose a document to replace"}</button></div>
  </Modal>;
}

export function DocDialog({ doc, onClose, onChanged, onDeleted, onRetry, retrying, onNewVersion, onViewPage, collections }: { doc: Doc | null; onClose: () => void; onChanged: () => void; onDeleted?: (name: string) => void; onRetry: (d: Doc) => Promise<boolean>; retrying: boolean; onNewVersion: (d: Doc, f: File) => void; onViewPage: (d: any, page: number) => void; collections: { id: string; name: string }[] }) {
  const [detail, setDetail] = useState<any>(null); const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  // Opening another document starts clean; a status change of the same one (retry, new version) refreshes in place, keeping focus.
  useEffect(() => { setDetail(null); setConfirm(false); setErr(null); setSaving(false); }, [doc?.id]);
  useEffect(() => { if (!doc) return; let live = true; api("GET", `documents/${doc.id}`).then((x) => live && setDetail(x)).catch(() => live && setErr("Couldn't load this document.")); return () => { live = false; }; }, [doc?.id, doc?.status, doc?.version_no]);
  const download = async () => { if (saving) return; setSaving(true); setErr(null); try { await downloadOriginal(doc!.id); } catch (e) { setErr(e instanceof ApiError || e instanceof Error ? e.message : "Couldn't download. Try again."); } setSaving(false); };
  const statusRef = useRef<HTMLParagraphElement>(null);
  const retry = async () => { if (await onRetry(doc!)) statusRef.current?.focus(); };
  const del = async () => { setBusy(true); try { await api("DELETE", `documents/${doc!.id}`); onDeleted?.(doc!.display_name); onChanged(); onClose(); } catch { setErr("Couldn't delete. Try again."); setBusy(false); } };
  // the loaded detail can outlive the dialog (closed) or belong to the previous document for one render
  const d = detail && detail.id === doc?.id ? detail : null; const warnings: string[] = d?.versions?.[0]?.diagnostics?.warnings ?? [];
  const modeCount = (m: string) => d?.pages?.filter((p: any) => p.mode === m).length ?? 0;
  return <Modal open={!!doc} onClose={onClose} title={doc?.display_name ?? ""} wide>
    {err && <p role="alert" className="text-danger text-sm">{err}</p>}
    {!d ? !err && <p className="text-ink-3">Loading…</p> : <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" disabled={!d.current_version_id || !["ready", "ready_with_warnings"].includes(d.status)} onClick={() => { onViewPage(d, 1); onClose(); }}>Open original</button>
        <button className="btn aria-disabled:opacity-50" disabled={!d.current_version_id} aria-disabled={saving} onClick={download}>{saving ? "Preparing…" : "Download original"}</button>
        <button className="btn" onClick={() => file.current?.click()}>Upload new version</button>
        <input ref={file} type="file" className="sr-only" aria-label="Choose the new version file" accept={ACCEPT} onChange={(e) => { const f = e.target.files?.[0]; if (f) { onNewVersion(doc!, f); onClose(); } e.target.value = ""; }} />
        <label className="flex items-center gap-2 text-sm ml-auto"><span className="text-ink-2">Collection</span>
          <select className="field !min-h-9 !w-auto" value={d.collection_id ?? ""} onChange={async (e) => { const collectionId = e.target.value || null; try { await api("PATCH", `documents/${d.id}`, { collectionId }); setErr(null); onChanged(); setDetail({ ...d, collection_id: collectionId }); } catch { setErr("Couldn't move the document. Try again."); } }}>
            <option value="">None</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      </div>
      {(doc!.status === "failed" || doc!.status === "processing") && <div className="flex flex-wrap items-center gap-3">
        <p ref={statusRef} tabIndex={-1} role="status" className={`text-sm min-w-0 ${doc!.status === "failed" ? "text-danger" : "text-ink-2"}`}>{doc!.status === "failed" ? ERR_TEXT[d.versions[0]?.error_code] ?? d.versions[0]?.error_message ?? "Processing failed." : "Reading it now."}</p>
        {doc!.status === "failed" && <button className="btn btn-sm aria-disabled:opacity-50" aria-disabled={retrying} onClick={retry}>{retrying ? "Retrying…" : "Retry reading"}</button>}</div>}
      {warnings.length > 0 && <div className="rounded-md border border-rule bg-paper p-3 text-sm"><p className="font-medium flex items-center gap-2"><span className="dot dot-warn" />Read this before relying on answers</p><ul className="mt-1 list-disc pl-5 text-ink-2">{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      {d.pages.length > 0 && <section><h3 className="font-semibold">How each page was read</h3>
        <p className="text-sm text-ink-2">{modeCount("digital")} read directly · {modeCount("vision_ocr")} read by OCR · {modeCount("unreadable")} unreadable</p>
        <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Pages">{d.pages.map((p: any) => <li key={p.page_no}><button className="btn btn-sm !min-w-9" title={`Page ${p.page_no}: ${p.mode.replace("_", " ")}${p.error_code ? " (" + p.error_code.replace(/_/g, " ") + ")" : ""}${Object.keys(p.flags ?? {}).length ? " — flagged" : ""}`} onClick={() => { onViewPage(d, p.page_no); onClose(); }}><span className={`dot ${p.mode === "unreadable" ? "dot-bad" : Object.keys(p.flags ?? {}).some((k) => ["hidden_text_without_image", "white_text_ops", "instruction_like_text"].includes(k)) ? "dot-warn" : "dot-ok"}`} />{p.page_no}</button></li>)}</ul></section>}
      {d.tables.length > 0 && <section><h3 className="font-semibold">Tables found</h3>
        {d.tables.map((t: any) => <div key={t.id} className="mt-2 overflow-x-auto"><p className="text-sm text-ink-2">{t.caption ?? "Untitled table"}, page{t.page_end > t.page_start ? `s ${t.page_start}–${t.page_end}` : ` ${t.page_start}`}</p>
          <table className="text-sm mt-1 border-collapse min-w-full"><thead><tr>{t.header.map((h: string, i: number) => <th key={i} scope="col" className="text-left font-semibold px-2 py-1 rule-b">{h}</th>)}</tr></thead><tbody>{t.rows.slice(0, 8).map((r: string[], i: number) => <tr key={i}>{r.map((c, k) => <td key={k} className="px-2 py-1 rule-b">{c}</td>)}</tr>)}</tbody></table>{t.rows.length > 8 && <p className="text-xs text-ink-3 mt-1">Showing 8 of {t.rows.length} rows.</p>}</div>)}</section>}
      <section><h3 className="font-semibold">Versions</h3>
        <ol className="mt-1 divide-y divide-rule border-y border-rule">{d.versions.map((v: any) => <li key={v.id} className="py-2 flex items-center gap-3 text-sm"><span className="font-medium w-8">v{v.version_no}</span><span className="flex-1 min-w-0 truncate text-ink-2">{v.original_filename} · {fmtBytes(Number(v.size_bytes ?? 0))} · {timeAgo(v.created_at)}</span>
          <span className="flex items-center gap-1.5"><span className={`dot ${v.id === d.current_version_id ? (v.status === "failed" ? "dot-bad" : "dot-ok") : ""}`} />{v.id === d.current_version_id ? (v.status === "failed" ? "Failed" : "Current") : "Superseded, not used"}</span></li>)}</ol></section>
      <section className="rule-t pt-4"><h3 className="font-semibold">Delete this document</h3>
        <p className="text-sm text-ink-2 mt-1">It stops being searchable immediately. The file, its extracted text, and any saved answers that quoted it are then removed from storage.</p>
        {!confirm ? <button className="btn btn-danger mt-2" onClick={() => setConfirm(true)}>Delete document…</button> : <div className="mt-2 flex gap-2 items-center flex-wrap"><span className="text-sm min-w-0 [overflow-wrap:anywhere]">Delete “{d.display_name}” and its saved answers?</span><button className="btn btn-danger" disabled={busy} onClick={del}>{busy ? "Deleting…" : "Yes, delete it"}</button><button className="btn" onClick={() => setConfirm(false)}>Keep it</button></div>}</section>
    </div>}
  </Modal>;
}

export function SettingsDialog({ open, onClose, email, onSignOut }: { open: boolean; onClose: () => void; email: string; onSignOut: () => void }) {
  const [usage, setUsage] = useState<any>(null); const [sess, setSess] = useState<any>(null); const [failed, setFailed] = useState(false);
  const load = () => { setFailed(false); api("GET", "usage").then(setUsage).catch(() => setFailed(true)); api("GET", "auth/sessions").then(setSess).catch(() => setFailed(true)); };
  useEffect(() => { if (open) load(); }, [open]);
  const pct = (a: number, b: number) => Math.min(100, Math.round((a / Math.max(1, b)) * 100));
  return <Modal open={open} onClose={onClose} title="Account and privacy">
    <div className="space-y-5 text-sm">
      <p className="[overflow-wrap:anywhere]">Signed in as <strong>{email}</strong>.</p>
      {failed ? <p role="alert" className="text-danger">Some account details didn't load. <button className="underline" onClick={load}>Try again</button></p> : !usage && <p className="text-ink-3">Loading usage…</p>}
      {usage && <section><h3 className="font-semibold text-base">Usage</h3>
        <ul className="mt-2 space-y-2">{[["Documents", usage.docs, usage.limits.docs, String(usage.docs)], ["Storage", usage.bytes, usage.limits.bytes, fmtBytes(usage.bytes)], ["Questions in the last 24 h", usage.chats24h, usage.limits.chatsPerDay, String(usage.chats24h)]].map(([l, a, b, t]: any) => <li key={l}><div className="flex justify-between"><span>{l}</span><span className="text-ink-2">{t} of {l === "Storage" ? fmtBytes(b) : b}</span></div><div className="h-1.5 bg-rule rounded mt-1"><div className="h-1.5 rounded bg-verdigris" style={{ width: `${pct(a, b)}%` }} /></div></li>)}</ul></section>}
      <section><h3 className="font-semibold text-base">Where your data goes</h3>
        <ul className="mt-1 list-disc pl-5 text-ink-2 space-y-1"><li>Files are stored privately and are only reachable through short-lived links created for you.</li>
          <li>To answer a question, the passages found are sent to the AI provider{usage ? ` (${usage.ai.llm === "mock" ? "none: this server is running a built-in test model" : usage.ai.llm})` : ""}. Embeddings for search are made by {usage ? (usage.ai.embeddings === "local" ? "a local test method" : usage.ai.embeddings) : "the configured provider"}.</li>
          <li>Scans, photos and images are sent to the AI provider for text recognition, up to {usage?.limits.ocrPagesPerDocument ?? 15} pages per document.</li>
          <li>Deleting a document revokes access at once, then removes its file, text, search index and quoted answers. A request already sent to the AI provider can't be recalled, and backups expire on the host's schedule.</li></ul></section>
      {usage?.ai.llmMock && <p className="rounded-md border border-rule bg-paper p-3">This server is in development mode: it uses a built-in test model and keyword-style search instead of a real AI provider. Answers are extracts, not reasoning.</p>}
      <SecurityPanel onSignedOut={onSignOut} />
      {sess && <section><h3 className="font-semibold text-base">Signed-in devices</h3>
        <ul className="mt-1 divide-y divide-rule border-y border-rule">{sess.sessions.map((s: any) => <li key={s.id} className="py-2 flex items-center gap-2"><span className="flex-1 min-w-0 truncate">{(s.user_agent ?? "Unknown device").slice(0, 60)}<span className="text-ink-3"> · {timeAgo(s.last_seen_at)}{s.id === sess.current ? " · this device" : ""}</span></span>
          {s.id !== sess.current && <button className="btn btn-sm" onClick={async () => { try { await api("DELETE", `auth/sessions/${s.id}`); load(); } catch { setFailed(true); } }}>Sign out</button>}</li>)}</ul></section>}
      <div className="flex justify-end"><button className="btn" onClick={onSignOut}>Sign out</button></div>
    </div></Modal>;
}
