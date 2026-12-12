"use client";
import { useEffect, useId, useRef, useState } from "react";
import { api, ApiError, fmtBytes, timeAgo } from "@/lib/api";
import { downloadOriginal } from "@/lib/download";
import { ERR_TEXT, type Doc } from "@/lib/types";
import type { Collision } from "@/lib/upload";
import type { Point } from "@/lib/summaries";
import { Icon } from "./icons";
import { DocSummary } from "./Summary";

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const titleId = useId();
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} className={`modal ${wide ? "wide" : ""}`} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} aria-labelledby={titleId}>
    {open && <><div className="modal-head"><h2 id={titleId}>{title}</h2><button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog"><Icon name="x" /></button></div>{children}</>}
  </dialog>;
}

export function CollisionDialog({ name, conflicts, onChoose }: { name: string; conflicts: Collision[]; onChoose: (c: { replace: Collision } | "separate" | "cancel") => void }) {
  const [pick, setPick] = useState<string | null>(conflicts.length === 1 ? conflicts[0]!.documentId : null);
  const target = conflicts.find((c) => c.documentId === pick);
  return <Modal open onClose={() => onChoose("cancel")} title="This name is already in your library">
    <div className="modal-body">
      <p>A document named <strong>“{name}”</strong> already exists. Replace as v{(target?.versionNo ?? conflicts[0]!.versionNo) + 1} (immediately supersedes the current version) or upload as a separate document?</p>
      {conflicts.length > 1 && <fieldset><legend>Several documents have this name. Choose the one to replace.</legend>
        {conflicts.map((c) => <label key={c.documentId} className="inline-row"><input type="radio" name="target" checked={pick === c.documentId} onChange={() => setPick(c.documentId)} />Version {c.versionNo}, status {c.status.replace(/_/g, " ")}</label>)}</fieldset>}
      <p>Once the new file is accepted, answers use only the new version. The old version stays in the history but is never used for answers.</p>
    </div>
    <div className="modal-actions">
      <button type="button" className="btn" onClick={() => onChoose("cancel")}>Cancel</button><button type="button" className="btn" onClick={() => onChoose("separate")}>Upload as separate document</button>
      <button type="button" className="btn btn-primary" disabled={!target} onClick={() => target && onChoose({ replace: target })}>{target ? `Replace as v${target.versionNo + 1}` : "Choose a document to replace"}</button></div>
  </Modal>;
}

export function DocDialog({ doc, onClose, onChanged, onDeleted, onRetry, retrying, onNewVersion, onViewPage, onViewPoint, collections }: { onViewPoint: (d: any, p: Point, versionId: string) => void; doc: Doc | null; onClose: () => void; onChanged: () => void; onDeleted?: (name: string) => void; onRetry: (d: Doc) => Promise<boolean>; retrying: boolean; onNewVersion: (d: Doc, f: File) => void; onViewPage: (d: any, page: number) => void; collections: { id: string; name: string }[] }) {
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
    {err && <p role="alert" className="fmsg is-error">{err}</p>}
    {!d ? !err && <div className="skeleton" aria-label="Loading"><i style={{ width: "60%" }} /><i style={{ width: "90%" }} /><i style={{ width: "75%" }} /><i style={{ width: "40%" }} /></div> : <div className="modal-body" style={{ gap: 20 }}>
      <div className="inline-row">
        <button type="button" className="btn btn-sm btn-primary" disabled={!d.current_version_id || !["ready", "ready_with_warnings"].includes(d.status)} onClick={() => { onViewPage(d, 1); onClose(); }}>Open original</button>
        <button type="button" className="btn btn-sm" disabled={!d.current_version_id} aria-disabled={saving} onClick={download}>{saving ? "Preparing…" : "Download original"}</button>
        <button type="button" className="btn btn-sm" onClick={() => file.current?.click()}>Upload new version</button>
        <input ref={file} type="file" hidden aria-label="Choose the new version file" onChange={(e) => { const f = e.target.files?.[0]; if (f) { onNewVersion(doc!, f); onClose(); } e.target.value = ""; }} />
      </div>
      <label className="inline-row">Folder
        <select className="field" value={d.collection_id ?? ""} onChange={async (e) => { const collectionId = e.target.value || null; try { await api("PATCH", `documents/${d.id}`, { collectionId }); setErr(null); onChanged(); setDetail({ ...d, collection_id: collectionId }); } catch { setErr("Couldn't move the document. Try again."); } }}>
          <option value="">Unfiled</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      {["ready", "ready_with_warnings"].includes(doc!.status) && <DocSummary doc={doc!} onOpen={(p, versionId) => { onViewPoint(d, p, versionId); onClose(); }} />}
      {(doc!.status === "failed" || doc!.status === "processing") && <div className="inline-row">
        <p ref={statusRef} tabIndex={-1} role="status" className={doc!.status === "failed" ? "fmsg is-error" : "fmsg"}>{doc!.status === "failed" ? ERR_TEXT[d.versions[0]?.error_code] ?? d.versions[0]?.error_message ?? "Processing failed." : "Reading it now."}</p>
        {doc!.status === "failed" && <button type="button" className="btn btn-sm" aria-disabled={retrying} onClick={retry}>{retrying ? "Retrying…" : "Retry reading"}</button>}</div>}
      {warnings.length > 0 && <div className="notice"><strong>Read this before relying on answers</strong><ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul></div>}
      {d.pages.length > 0 && <section className="doc-section"><h3>How each page was read</h3>
        <p>{modeCount("digital")} read directly · {modeCount("vision_ocr")} read by OCR · {modeCount("unreadable")} unreadable</p>
        <ul className="page-chips" aria-label="Pages">{d.pages.map((p: any) => <li key={p.page_no}><button type="button" className="btn btn-sm" title={`Page ${p.page_no}: ${p.mode.replace("_", " ")}${p.error_code ? " (" + p.error_code.replace(/_/g, " ") + ")" : ""}${Object.keys(p.flags ?? {}).length ? " — flagged" : ""}`} onClick={() => { onViewPage(d, p.page_no); onClose(); }}><span className={`pip ${p.mode === "unreadable" ? "bad" : Object.keys(p.flags ?? {}).some((k) => ["hidden_text_without_image", "white_text_ops", "instruction_like_text"].includes(k)) ? "warn" : ""}`} />{p.page_no}</button></li>)}</ul></section>}
      {d.tables.length > 0 && <section className="doc-section"><h3>Tables found</h3>
        {d.tables.map((t: any) => <div key={t.id} className="data-table"><p>{t.caption ?? "Untitled table"}, page{t.page_end > t.page_start ? `s ${t.page_start}–${t.page_end}` : ` ${t.page_start}`}</p>
          <table><thead><tr>{t.header.map((h: string, i: number) => <th key={i} scope="col">{h}</th>)}</tr></thead><tbody>{t.rows.slice(0, 8).map((r: string[], i: number) => <tr key={i}>{r.map((c, k) => <td key={k}>{c}</td>)}</tr>)}</tbody></table>{t.rows.length > 8 && <p className="fmsg">Showing 8 of {t.rows.length} rows.</p>}</div>)}</section>}
      <section className="doc-section"><h3>Versions</h3>
        <ol className="versions">{d.versions.map((v: any) => <li key={v.id} className={v.id === d.current_version_id && v.status !== "failed" ? "cur" : ""}><b>v{v.version_no}</b><div><strong>{v.id === d.current_version_id ? (v.status === "failed" ? "Failed" : "Current") : "Superseded, not used"}</strong><small>{v.original_filename} · {fmtBytes(Number(v.size_bytes ?? 0))}</small></div><time>{timeAgo(v.created_at)}</time></li>)}</ol></section>
      <section className="doc-section"><h3>Delete this document</h3>
        <p>It stops being searchable immediately. The file, its extracted text, and any saved answers that quoted it are then removed from storage.</p>
        {!confirm ? <div className="inline-row" style={{ marginTop: 10 }}><button type="button" className="btn btn-sm btn-danger-quiet" onClick={() => setConfirm(true)}>Delete document…</button></div>
          : <div className="inline-row" style={{ marginTop: 10 }}><span>Delete “{d.display_name}” and its saved answers?</span><button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={del}>{busy ? "Deleting…" : "Yes, delete it"}</button><button type="button" className="btn btn-sm" onClick={() => setConfirm(false)}>Keep it</button></div>}</section>
    </div>}
  </Modal>;
}

export function RenameDialog({ title, onClose, onSave }: { title: string; onClose: () => void; onSave: (t: string) => void }) {
  const [value, setValue] = useState(title);
  const next = value.replace(/\s+/g, " ").trim();
  return <Modal open onClose={onClose} title="Rename conversation">
    <form onSubmit={(e) => { e.preventDefault(); if (next && next !== title) onSave(next); else onClose(); }}>
      <div className="fgroup"><label htmlFor="rename-title">Name</label><input id="rename-title" className="field" autoFocus onFocus={(e) => e.target.select()} maxLength={80} value={value} onChange={(e) => setValue(e.target.value)} /></div>
      <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button type="submit" className="btn btn-primary" disabled={!next}>Save</button></div>
    </form>
  </Modal>;
}
