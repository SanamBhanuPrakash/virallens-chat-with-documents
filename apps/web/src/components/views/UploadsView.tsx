"use client";
// Uploads: what is in flight, what needs a decision, what finished (#upload in design-lab/v5/focus-soft.html).
// Every step shown comes from the browser's own upload phases or from what the worker reports; nothing is simulated.
import { useEffect, useRef, useState } from "react";
import { api, ApiError, fmtBytes } from "@/lib/api";
import { useToast } from "@/lib/toast";
import type { Doc } from "@/lib/types";
import type { UpItem, useUploads } from "@/lib/useUploads";
import { CloseButton, errorText, Icon, isBusy, isReady, Panel, plural, progressOf, Tag, useDetail, useWide } from "./common";

export type UploadsViewProps = {
  uploads: ReturnType<typeof useUploads>; docs: Doc[]; folders: { id: string; name: string }[];
  onOpenDoc: (doc: Doc) => void; onAsk: (ids: string[]) => void; onChanged: () => void;
};
type Group = "active" | "attention" | "done";
type Row = { key: string; name: string; group: Group; badge: [string, string]; meta: string; frac?: number | null; item?: UpItem; doc?: Doc };
const GROUPS: [Group, string][] = [["active", "In progress"], ["attention", "Needs attention"], ["done", "Finished"]];

// Remembered across visits to this screen: what finished while the app was open, what the user dismissed, where a failed upload stopped.
const watched = new Set<string>(); const stoppedAt = new Map<string, UpItem["phase"]>();
const DISMISS_KEY = "vl-uploads-dismissed";
const readDismissed = (): string[] => { try { return JSON.parse(sessionStorage.getItem(DISMISS_KEY) ?? "[]"); } catch { return []; } };
const versionKey = (d: Doc) => `${d.id}:${d.generation}`;

function clientRow(u: UpItem): Row {
  const base = { key: u.id, name: u.name, item: u };
  if (u.phase === "error") return { ...base, group: "attention", badge: ["badge-bad", "Failed"], meta: u.error ?? "Upload failed." };
  if (u.phase === "duplicate") return { ...base, group: "attention", badge: ["", "Duplicate"], meta: `Already in your library${u.duplicate && u.duplicate.name !== u.name ? ` as “${u.duplicate.name}”` : ""}, so nothing was uploaded.` };
  if (u.phase === "waiting") return { ...base, group: "attention", badge: ["badge-busy", "Waiting"], meta: "A file with this name exists. Waiting for your choice." };
  if (u.phase === "done") return { ...base, group: "done", badge: ["badge-ok", "Uploaded"], meta: "Stored. Reading it now." };
  if (u.phase === "uploading") return { ...base, group: "active", badge: ["badge-busy", "Uploading"], meta: `Uploading to private storage · ${Math.round(u.progress * 100)}%`, frac: u.progress };
  return { ...base, group: "active", badge: ["badge-busy", u.phase === "hashing" ? "Preparing" : "Checking"], meta: u.phase === "hashing" ? "Fingerprinting the file on your device" : "Checking file type and checksum", frac: null };
}
function docRow(d: Doc): Row {
  const base = { key: versionKey(d), name: d.display_name, doc: d };
  if (d.status === "failed") return { ...base, group: "attention", badge: ["badge-bad", "Failed"], meta: errorText(d.error_code, d.error_message) };
  if (isBusy(d)) { const p = progressOf(d); return { ...base, group: "active", badge: ["badge-busy", p?.stage === "indexing" ? "Indexing" : "Reading"], meta: p?.text ?? "Waiting to be read", frac: p ? p.frac : null }; }
  return { ...base, group: "done", badge: ["badge-ok", "Ready"], meta: [d.page_count ? plural(d.page_count, "page") : "", d.size_bytes != null ? fmtBytes(Number(d.size_bytes)) : "", d.version_no > 1 ? `version ${d.version_no}` : "", d.status === "ready_with_warnings" ? "read with warnings" : ""].filter(Boolean).join(" · ") };
}

type Step = { label: string; state: "done" | "now" | "todo" | "fail" | "skipped"; detail?: string };
const STATE_TEXT = { done: "done", now: "in progress", todo: "waiting", fail: "failed", skipped: "skipped" };
const LOCAL = ["Fingerprinted on your device", "Uploaded to private storage", "File type and checksum verified", "Pages read", "Indexed for search", "Ready to ask"];
function steps(row: Row, ocrPages: number, passages: number | undefined): Step[] {
  const u = row.item, d = row.doc;
  if (u) {
    const phase = u.phase === "error" ? stoppedAt.get(u.id) ?? "hashing" : u.phase;
    const at = { hashing: 0, waiting: 1, uploading: 1, verifying: 2, done: 3, duplicate: 1, error: 0 }[phase];
    return LOCAL.map((label, i) => {
      if (u.phase === "duplicate") return { label, state: i === 0 ? "done" : "skipped", detail: i === 0 ? "Identical to a file you have" : undefined };
      if (i < at) return { label, state: "done" };
      if (i > at) return { label, state: "todo" };
      if (u.phase === "error") return { label, state: "fail", detail: u.error };
      return { label, state: "now", detail: u.phase === "uploading" ? `${Math.round(u.progress * 100)}% sent` : u.phase === "waiting" ? "Waiting for your choice" : undefined };
    });
  }
  const doc = d!; const p = progressOf(doc); const ready = isReady(doc);
  const list = ["Uploaded to private storage", "File type and checksum verified", "Pages read", ...(p?.stage === "ocr" || ocrPages ? ["Scanned pages read with OCR"] : []), "Indexed for search", "Ready to ask"];
  const stageLabel = p?.stage === "indexing" ? "Indexed for search" : p?.stage === "ocr" ? "Scanned pages read with OCR" : "Pages read";
  // A failure without a reported stage is shown as its own line rather than pinned on a guessed step.
  if (doc.status === "failed" && !p) return [...list.slice(0, 2).map((label): Step => ({ label, state: "done" })), { label: "Processing stopped", state: "fail", detail: errorText(doc.error_code, doc.error_message) }, { label: "Ready to ask", state: "todo" }];
  const at = ready ? list.length : list.indexOf(stageLabel);
  return list.map((label, i) => {
    if (i < at) return { label, state: "done", detail: !ready ? undefined : label === "Pages read" && doc.page_count ? plural(doc.page_count, "page") : label.startsWith("Scanned") ? plural(ocrPages, "page") : label === "Indexed for search" && passages ? plural(passages, "passage") : undefined };
    if (i > at) return { label, state: "todo" };
    if (doc.status === "failed") return { label, state: "fail", detail: errorText(doc.error_code, doc.error_message) };
    return { label, state: "now", detail: p?.text ?? "Waiting to be read" };
  });
}

function Inspector({ row, onClose, onOpenDoc }: { row: Row; onClose: () => void; onOpenDoc: (d: Doc) => void }) {
  const { detail } = useDetail(row.doc);
  const current = detail?.versions.find((v) => v.id === detail.current_version_id);
  const warnings: string[] = current?.diagnostics?.warnings ?? [];
  const list = steps(row, detail?.pages.filter((p) => p.mode === "vision_ocr").length ?? 0, current?.diagnostics?.chunks);
  const searchable = !!row.doc && isReady(row.doc);
  return <>
    <div className="panel-head"><Tag name={row.name} /><div><h2 title={row.name}>{row.name}</h2><p>{row.group === "active" ? "Processing" : row.group === "done" ? "Finished" : row.item?.phase === "duplicate" ? "Already in your library" : row.item?.phase === "waiting" ? "Waiting for you" : "Stopped"}</p></div><CloseButton onClose={onClose} /></div>
    <div className="insp-body" tabIndex={0} role="region" aria-label={`Processing steps for ${row.name}`}>
      <h3>Processing</h3>
      <ol className="steps">{list.map((s) => <li key={s.label} className={s.state}><span className="dot" aria-hidden="true">{s.state === "done" ? <Icon n="check" s={12} /> : s.state === "fail" ? <Icon n="x" s={12} /> : null}</span><span>{s.label}{s.detail && <small>{s.detail}</small>}<span className="sr-only">, {STATE_TEXT[s.state]}</span></span></li>)}</ol>
      <dl className="facts">
        {row.doc?.size_bytes != null && <div><dt>Size</dt><dd>{fmtBytes(Number(row.doc.size_bytes))}</dd></div>}
        <div><dt>Searchable</dt><dd>{searchable ? "Yes" : row.item?.phase === "duplicate" ? "Yes, as the copy you already have" : "Not yet. Questions skip this file."}</dd></div>
      </dl>
      {warnings.length > 0 && <><h3>Warnings</h3><ul className="notice v-warns">{warnings.map((w) => <li key={w}><Icon n="alert" s={15} /><span>{w}</span></li>)}</ul></>}
      {row.doc && <div className="insp-actions"><button type="button" className="btn btn-sm" onClick={() => onOpenDoc(row.doc!)}><Icon n="file" s={15} /> Document details</button></div>}
    </div>
  </>;
}

export function UploadsView({ uploads, docs, folders, onOpenDoc, onAsk, onChanged }: UploadsViewProps) {
  const toast = useToast(); const wide = useWide();
  const [selKey, setSelKey] = useState<string | null>(null); const [drawer, setDrawer] = useState(false);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set(typeof window === "undefined" ? [] : readDismissed()));
  const [retrying, setRetrying] = useState<string | null>(null); const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null); const target = useRef<{ documentId: string; generation: number } | { item: string } | null>(null);

  for (const u of uploads.items) if (u.phase !== "error") stoppedAt.set(u.id, u.phase);
  for (const d of docs) if (isBusy(d)) watched.add(d.id);
  useEffect(() => { try { sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...dismissed])); } catch { /* private mode */ } }, [dismissed]);

  const day = Date.now() - 86_400_000;
  const serverRows = docs.filter((d) => isBusy(d) || d.status === "failed" || (isReady(d) && (watched.has(d.id) || +new Date(d.created_at) > day))).filter((d) => !dismissed.has(versionKey(d))).map(docRow);
  // a just-finished client item and the server's row for it are the same file: show it once
  const clientRows = uploads.items.filter((u) => !(u.phase === "done" && docs.some((d) => d.display_name === u.name))).map(clientRow);
  const rows = [...clientRows, ...serverRows];
  const grouped = GROUPS.map(([g, title]) => ({ g, title, list: rows.filter((r) => r.group === g) })).filter((x) => x.list.length);
  const selected = rows.find((r) => r.key === selKey) ?? (wide ? grouped[0]?.list[0] : undefined);
  const n = (g: Group) => rows.filter((r) => r.group === g).length;
  const summary = [n("active") && `${n("active")} in progress`, n("attention") && `${n("attention")} need${n("attention") === 1 ? "s" : ""} attention`, n("done") && `${n("done")} finished`].filter(Boolean).join(" · ") || "Nothing uploading";

  const start = (files: File[]) => { if (files.length) uploads.start(files); };
  const choose = (t: typeof target.current) => { target.current = t; picker.current?.click(); };
  const picked = (files: File[]) => {
    const t = target.current; target.current = null; if (!files.length) return;
    if (t && "documentId" in t) uploads.start(files.slice(0, 1), t);
    else { if (t) uploads.dismiss(t.item); uploads.start(files); }
  };
  const show = (key: string) => { setSelKey(key); setDrawer(true); };
  // the row is about to disappear: move focus somewhere that stays
  const refocus = () => document.getElementById("page-title")?.focus();
  const hide = (d: Doc) => { setDismissed((s) => new Set(s).add(versionKey(d))); refocus(); };
  const retry = async (d: Doc) => {
    if (retrying) return; setRetrying(d.id);
    try { await api("POST", `documents/${d.id}/retry`); toast(`Reading “${d.display_name}” again`, { tone: "ok" }); refocus(); }
    catch (e) { toast(e instanceof ApiError ? e.message : "Couldn't retry. Try again.", { tone: "bad" }); }
    onChanged(); setRetrying(null);
  };
  const openDuplicate = async (u: UpItem) => {
    const id = u.duplicate!.documentId;
    try { const d = docs.find((x) => x.id === id) ?? await api<Doc>("GET", `documents/${id}`); onOpenDoc(d); }
    catch { toast("Couldn't open that document. It may have been deleted.", { tone: "bad" }); }
  };

  // uploading into a folder a file that is already in the library: offer to move that one instead
  const moveHere = async (u: UpItem) => {
    try { await api("POST", "documents/bulk-collection", { ids: [u.duplicate!.documentId], collectionId: u.collectionId }); toast("Moved into the folder", { tone: "ok" }); uploads.dismiss(u.id); refocus(); }
    catch { toast("Couldn't move it. Try again.", { tone: "bad" }); }
    onChanged();
  };
  const actions = (r: Row) => {
    const u = r.item, d = r.doc;
    if (u?.phase === "duplicate") return <>
      {folders.some((f) => f.id === u.collectionId) && <button type="button" className="btn btn-sm" onClick={() => moveHere(u)}>Move it to {folders.find((f) => f.id === u.collectionId)!.name}</button>}
      <button type="button" className="btn btn-sm" aria-label={`View document: ${u.duplicate!.name}`} onClick={() => openDuplicate(u)}>View document</button>
      <button type="button" className="btn btn-sm" aria-label={`Upload anyway: ${u.name}, as a separate document`} onClick={() => { uploads.uploadAnyway(u.id); refocus(); }}>Upload anyway</button>
      <button type="button" className="btn btn-sm" aria-label={`Dismiss ${u.name}`} onClick={() => { uploads.dismiss(u.id); refocus(); }}>Dismiss</button></>;
    if (u?.phase === "error") return <>
      <button type="button" className="btn btn-sm" aria-label={`Choose file again: ${u.name}`} onClick={() => choose({ item: u.id })}><Icon n="upload" s={14} /> Choose file again</button>
      <button type="button" className="btn btn-sm" aria-label={`Dismiss ${u.name}`} onClick={() => { uploads.dismiss(u.id); refocus(); }}>Dismiss</button></>;
    if (d?.status === "failed") return <>
      <button type="button" className="btn btn-sm" aria-label={`Retry reading ${d.display_name}`} aria-disabled={retrying === d.id} onClick={() => retry(d)}><Icon n="refresh" s={14} /> {retrying === d.id ? "Retrying…" : "Retry"}</button>
      <button type="button" className="btn btn-sm" aria-label={`Replace file: ${d.display_name}`} onClick={() => choose({ documentId: d.id, generation: d.generation })}><Icon n="upload" s={14} /> Replace file</button>
      <button type="button" className="btn btn-sm" aria-label={`Dismiss ${d.display_name}`} onClick={() => hide(d)}>Dismiss</button></>;
    if (d && isReady(d)) return <>
      <button type="button" className="btn btn-sm" aria-label={`Ask about it: ${d.display_name}`} onClick={() => onAsk([d.id])}><Icon n="chat" s={14} /> Ask about it</button>
      <button type="button" className="btn btn-sm" aria-label={`Dismiss ${d.display_name}`} onClick={() => hide(d)}>Dismiss</button></>;
    return null;
  };

  return <div className="work v-work" tabIndex={0} role="region" aria-label="Uploads">
    <div className="work-head"><div><h1 id="page-title" tabIndex={-1}>Uploads</h1><p role="status">{summary}</p></div></div>
    <div className={`strip${over ? " v-over" : ""}`}
      onDragOver={(e) => { if (!e.dataTransfer.types.includes("Files")) return; e.preventDefault(); e.stopPropagation(); setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); document.body.classList.remove("dragging"); start([...e.dataTransfer.files]); }}>
      <Icon n="upload" s={22} />
      <div><strong>Drop or paste files here</strong><p>PDF, Office files, images, and text or code files, up to 25 MB. A file with the same name can replace the old version.</p></div>
      <button type="button" className="btn btn-primary" onClick={() => choose(null)}>Choose files</button>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { picked([...(e.target.files ?? [])]); e.target.value = ""; }} />
    </div>

    {grouped.map(({ g, title, list }) => <section key={g} aria-labelledby={`v-g-${g}`}>
      <h2 className="group-h" id={`v-g-${g}`}>{title}</h2>
      <ul className="queue">{list.map((r) => {
        const isOpen = selected?.key === r.key && (wide || drawer); const act = actions(r); const u = r.item;
        return <li key={r.key} className={`qrow${isOpen ? " is-open" : ""}`} data-stage={g === "attention" && r.badge[0] === "badge-bad" ? "failed" : g} onClick={(e) => { if ((e.target as Element).closest("button")) return; (e.currentTarget.querySelector(".rowbtn") as HTMLElement).focus(); show(r.key); }}>
          <Tag name={r.name} />
          <div><button type="button" className="rowbtn" aria-current={isOpen ? "true" : undefined} onClick={() => show(r.key)}>{r.name}</button></div>
          <div className="q-side"><span className={`badge ${r.badge[0]}`}>{r.badge[1]}</span>
            {u?.phase === "uploading" && <button type="button" className="icon-btn" aria-label={`Cancel upload of ${r.name}`} onClick={() => { uploads.cancel(u.id); refocus(); }}><Icon n="x" s={16} /></button>}</div>
          <p className="u-meta">{r.meta}</p>
          {r.frac !== undefined && <div className={`bar${r.frac === null ? " v-wait" : ""}`} role="progressbar" aria-label={`Progress of ${r.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={r.frac === null ? undefined : Math.round(r.frac * 100)} aria-valuetext={r.meta}><i style={r.frac === null ? undefined : { transform: `translateX(${(r.frac - 1) * 100}%)` }} /></div>}
          {act && <div className="u-actions">{act}</div>}
        </li>;
      })}</ul>
    </section>)}
    {!rows.length && <div className="empty"><strong>Nothing uploading</strong>Files you add appear here with each processing step.</div>}
    <p className="fineprint"><Icon n="lock" s={16} /> A file can be asked about only after it shows Ready.</p>

    {selected && (wide || drawer) && <Panel label="Upload details" drawer={!wide} onClose={() => setDrawer(false)}>
      <Inspector key={selected.key} row={selected} onClose={() => setDrawer(false)} onOpenDoc={(d) => { setDrawer(false); onOpenDoc(d); }} /></Panel>}
  </div>;
}
