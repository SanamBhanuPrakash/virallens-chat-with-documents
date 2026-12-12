"use client";
import { useRef, useState } from "react";
import { fmtBytes } from "@/lib/api";
import { downloadOriginal } from "@/lib/download";
import { useToast } from "@/lib/toast";
import type { Doc } from "@/lib/types";
import type { Point } from "@/lib/summaries";
import { DocSummary } from "../Summary";
import { CloseButton, errorText, Icon, isBusy, isReady, progressOf, shortDate, StatusBadge, Tag, typeOf, useDetail } from "./common";

type Props = {
  doc: Doc; collections: { id: string; name: string }[]; collectionId: string | null; retrying: boolean;
  onClose: () => void; onDelete: () => void; onRetry: () => void; onMove: (collectionId: string | null) => void;
  onOpenDoc: (d: Doc) => void; onOpenPage: (d: Doc, page: number) => void; onOpenPoint: (d: Doc, p: Point, versionId: string) => void; onNewVersion?: (d: Doc, file: File) => void;
};
export function DocInspector({ doc, collections, collectionId, retrying, onClose, onDelete, onRetry, onMove, onOpenDoc, onOpenPage, onOpenPoint, onNewVersion }: Props) {
  const toast = useToast(); const { detail, failed, reload } = useDetail(doc);
  const [saving, setSaving] = useState(false); const file = useRef<HTMLInputElement>(null);
  const ready = isReady(doc);
  const current = detail?.versions.find((v) => v.id === detail.current_version_id);
  const warnings: string[] = current?.diagnostics?.warnings ?? [];
  const count = (mode: string) => detail?.pages.filter((p) => p.mode === mode).length ?? 0;
  const download = async () => {
    if (saving) return; setSaving(true);
    try { toast(`Saved “${await downloadOriginal(doc.id)}”`, { tone: "ok" }); } catch (e) { toast(e instanceof Error ? e.message : "Couldn't download. Try again.", { tone: "bad" }); }
    setSaving(false);
  };
  return <>
    <div className="panel-head"><Tag name={doc.display_name} /><div>
      <h2 title={doc.display_name}>{doc.display_name}</h2>
      <p>{ready ? `Version ${doc.version_no} is used for answers` : doc.status === "failed" ? "Not used for answers" : "Not searchable yet"}</p></div><CloseButton onClose={onClose} /></div>
    <div className="insp-body" tabIndex={0} role="region" aria-label={`Details of ${doc.display_name}`}>
      <dl className="facts">
        <div><dt>Status</dt><dd><StatusBadge doc={doc} /></dd></div>
        <div><dt>Type</dt><dd>{typeOf(doc.display_name)}</dd></div>
        <div><dt>Size</dt><dd>{doc.size_bytes != null ? fmtBytes(Number(doc.size_bytes)) : "Unknown"}</dd></div>
        <div><dt>Pages</dt><dd>{doc.page_count || "Not read"}</dd></div>
        <div><dt>Updated</dt><dd>{current ? shortDate(current.created_at) : <span className="v-sk v-sk-s" />}</dd></div>
        <div><dt>Encryption</dt><dd>{!current ? <span className="v-sk v-sk-s" /> : current.encrypted ? "AES-256-GCM, own key" : "Not encrypted by the app"}</dd></div>
        {collections.length > 0 && <div><dt><label htmlFor="v-coll">Folder</label></dt><dd><select id="v-coll" className="field v-mini" value={collectionId ?? ""} onChange={(e) => onMove(e.target.value || null)}><option value="">Unfiled</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></dd></div>}
      </dl>
      {doc.status === "failed" && <p className="notice v-bad">{errorText(doc.error_code, doc.error_message)}</p>}
      {isBusy(doc) && <p className="notice" role="status">{progressOf(doc)?.text ?? "Waiting to be read."}</p>}
      <div className="insp-actions">
        {ready && <button type="button" className="btn btn-sm" onClick={() => onOpenPage(doc, 1)}><Icon n="file" s={15} /> Open page 1</button>}
        {doc.status === "failed" && <button type="button" className="btn btn-sm" aria-disabled={retrying} onClick={onRetry}><Icon n="refresh" s={15} /> {retrying ? "Retrying…" : "Retry"}</button>}
        <button type="button" className="btn btn-sm" aria-disabled={saving} onClick={download}><Icon n="download" s={15} /> {saving ? "Preparing…" : "Download original"}</button>
        <button type="button" className="btn btn-sm" onClick={() => (onNewVersion ? file.current?.click() : onOpenDoc(doc))}><Icon n="upload" s={15} /> New version</button>
        <input ref={file} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) onNewVersion?.(doc, f); e.target.value = ""; }} />
        <button type="button" className="btn btn-sm btn-danger-quiet" onClick={onDelete}><Icon n="trash" s={15} /> Delete</button>
      </div>
      {ready && <DocSummary doc={doc} onOpen={(p, versionId) => onOpenPoint(doc, p, versionId)} />}
      {warnings.length > 0 && <><h3>Read before relying on answers</h3><ul className="notice v-warns">{warnings.map((w) => <li key={w}><Icon n="alert" s={15} /><span>{w}</span></li>)}</ul></>}
      {detail && detail.pages.length > 0 && <><h3>How it was read</h3><p className="muted">{count("digital")} read directly, {count("vision_ocr")} read by OCR, {count("unreadable")} unreadable.</p></>}
      {detail && detail.tables.length > 0 && <><h3>Tables found</h3><ul className="versions v-tables">{detail.tables.map((t) => <li key={t.id}><strong>{t.caption ?? "Untitled table"}</strong><button type="button" className="link" onClick={() => onOpenPage(doc, t.page_start)}>Page {t.page_start}{t.page_end > t.page_start ? `–${t.page_end}` : ""}</button></li>)}</ul></>}
      <h3>Versions</h3>
      {failed ? <p className="notice" role="alert">Version history didn't load. <button type="button" className="link" onClick={reload}>Try again</button></p>
        : !detail ? <ul className="versions" aria-label="Loading versions"><li><span className="v-sk v-sk-s" /><span className="v-sk" /></li></ul>
          : <ul className="versions">{detail.versions.map((v) => {
            const isCur = v.id === detail.current_version_id;
            const [title, sub] = isCur ? (v.status === "failed" ? ["Could not be read", "Not used for answers"] : ready ? ["Current", "Used for answers"] : ["Being read", "Not used yet"]) : v.status === "uploading" ? ["Upload not finished", "Not used for answers"] : ["Replaced", "Kept in history, never used"];
            return <li key={v.id} className={isCur && ready ? "cur" : ""}><b>v{v.version_no}</b><div><strong>{title}</strong><small>{sub}</small></div><time dateTime={v.created_at}>{shortDate(v.created_at)}</time></li>;
          })}</ul>}
    </div>
  </>;
}
