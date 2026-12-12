"use client";
import { useEffect, useMemo, useState } from "react";
import { api, fmtBytes, timeAgo } from "@/lib/api";
import type { Doc, SearchResult } from "@/lib/types";
import { Modal } from "./Dialogs";
import { PageThumb } from "./PageThumb";
import { docStatus } from "./Library";

type Coll = { id: string; name: string };
const extOf = (n: string) => n.toLowerCase().match(/\.(\w+)$/)?.[1] ?? "";
const TYPES: Record<string, string> = { pdf: "PDF", docx: "Word", pptx: "Slides", xlsx: "Excel", csv: "CSV", tsv: "CSV", png: "Image", jpg: "Image", jpeg: "Image", webp: "Image", gif: "Image", bmp: "Image", txt: "Text", md: "Text", markdown: "Text", html: "Web", htm: "Web" };
const typeOf = (n: string) => TYPES[extOf(n)] ?? "Code";
function Snippet({ text }: { text: string }) { return <>{text.split(/(⟦[^⟧]*⟧)/g).map((s, i) => (s.startsWith("⟦") ? <mark key={i} className="hl">{s.slice(1, -1)}</mark> : <span key={i}>{s}</span>))}</>; }

/** Document manager: search by name or by contents, filter, sort, select any subset (or all), then delete, move or ask only those. */
export function ManageDialog({ open, docs, collections, onClose, onChanged, onAskOnly, onOpenDoc, onRetry, retrying, toast }: { onRetry: (d: Doc) => Promise<boolean>; retrying: Set<string>; open: boolean; docs: Doc[]; collections: Coll[]; onClose: () => void; onChanged: () => void; onAskOnly: (ids: string[]) => void; onOpenDoc: (d: Doc) => void; toast: (t: string, o?: { tone?: "ok" | "bad" | "info" }) => void }) {
  const [q, setQ] = useState(""); const [type, setType] = useState("all"); const [status, setStatus] = useState("all"); const [sort, setSort] = useState<"new" | "name" | "size">("new");
  const [sel, setSel] = useState<Set<string>>(new Set()); const [hits, setHits] = useState<SearchResult | null>(null); const [confirm, setConfirm] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { if (!open) { setQ(""); setSel(new Set()); setConfirm(false); setHits(null); } }, [open]);
  useEffect(() => {
    if (q.trim().length < 2) { setHits(null); return; }
    let live = true; const t = setTimeout(() => api<SearchResult>("GET", `search?q=${encodeURIComponent(q.trim())}`).then((r) => live && setHits(r)).catch(() => live && setHits(null)), 220);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  const hitMap = useMemo(() => new Map((hits?.documents ?? []).map((d) => [d.documentId, d])), [hits]);
  const types = useMemo(() => [...new Set(docs.map((d) => typeOf(d.display_name)))].sort(), [docs]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase(); const searching = s.length >= 2;
    let r = docs.filter((d) => (type === "all" || typeOf(d.display_name) === type) && (status === "all" || (status === "ready" ? d.status === "ready" || d.status === "ready_with_warnings" : d.status === status)));
    if (searching) r = r.filter((d) => hitMap.has(d.id) || d.display_name.toLowerCase().includes(s));
    return [...r].sort((a, b) => sort === "name" ? a.display_name.localeCompare(b.display_name) : sort === "size" ? Number(b.size_bytes ?? 0) - Number(a.size_bytes ?? 0) : +new Date(b.created_at) - +new Date(a.created_at));
  }, [docs, q, type, status, sort, hitMap]);
  const ids = rows.map((d) => d.id); const all = ids.length > 0 && ids.every((i) => sel.has(i)); const some = ids.some((i) => sel.has(i)) && !all;
  const toggleAll = () => setSel((s) => { const n = new Set(s); if (all) ids.forEach((i) => n.delete(i)); else ids.forEach((i) => n.add(i)); return n; });
  const chosen = docs.filter((d) => sel.has(d.id));
  const del = async () => { setBusy(true); try { const r = await api<{ deleted: number }>("POST", "documents/bulk-delete", { ids: chosen.map((d) => d.id) }); toast(`${r.deleted} document${r.deleted === 1 ? "" : "s"} deleted. Files and text are being removed.`, { tone: "ok" }); setSel(new Set()); setConfirm(false); onChanged(); } catch { toast("Couldn't delete. Try again.", { tone: "bad" }); } setBusy(false); };
  const move = async (cid: string) => { try { await api("POST", "documents/bulk-collection", { ids: chosen.map((d) => d.id), collectionId: cid || null }); toast(cid ? "Added to collection" : "Removed from collection", { tone: "ok" }); onChanged(); } catch { toast("Couldn't update the collection", { tone: "bad" }); } };
  return (
    <Modal open={open} onClose={onClose} title="Manage documents" wide>
      <div className="flex flex-wrap gap-2 items-center">
        <input type="search" className="field flex-1 min-w-[14rem] !rounded-full" placeholder="Search names and contents" aria-label="Search all documents" autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="sr-only" htmlFor="m-type">Type</label><select id="m-type" className="field !w-auto !min-h-10 !rounded-full" value={type} onChange={(e) => setType(e.target.value)}><option value="all">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
        <label className="sr-only" htmlFor="m-status">Status</label><select id="m-status" className="field !w-auto !min-h-10 !rounded-full" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Any status</option><option value="ready">Ready</option><option value="processing">Processing</option><option value="failed">Failed</option></select>
        <label className="sr-only" htmlFor="m-sort">Sort</label><select id="m-sort" className="field !w-auto !min-h-10 !rounded-full" value={sort} onChange={(e) => setSort(e.target.value as any)}><option value="new">Newest first</option><option value="name">Name</option><option value="size">Largest first</option></select>
      </div>
      <div className="mt-3 flex items-center gap-3 rounded-xl bg-paper px-3 py-2 text-sm sticky top-0 z-10 border border-rule">
        <label className="flex items-center gap-2 font-medium whitespace-nowrap"><input type="checkbox" className="accent-[var(--c-green)] w-4 h-4" checked={all} ref={(el) => { if (el) el.indeterminate = some; }} onChange={toggleAll} aria-label="Select all shown documents" />{all ? "All" : some ? `${sel.size} selected` : "Select all"} ({rows.length})</label>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {sel.size > 0 && !confirm && <>
            <button className="btn btn-sm" onClick={() => { onAskOnly(chosen.map((d) => d.id)); onClose(); }}>Ask only these</button>
            {collections.length > 0 && <select className="field !w-auto !min-h-8 !rounded-full !py-0 text-sm" aria-label="Add selected to collection" value="" onChange={(e) => e.target.value !== "" && move(e.target.value === "__none" ? "" : e.target.value)}><option value="">Add to collection…</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="__none">Remove from collection</option></select>}
            <button className="btn btn-sm btn-danger" onClick={() => setConfirm(true)}>Delete {sel.size}…</button></>}
          {sel.size > 0 && <button className="btn btn-sm btn-ghost" onClick={() => { setSel(new Set()); setConfirm(false); }}>Clear</button>}
        </div>
      </div>
      {confirm && (
        <div role="alertdialog" aria-label="Confirm delete" className="mt-2 rounded-xl border border-danger/40 p-3 text-sm">
          <p className="font-semibold">Delete {chosen.length} document{chosen.length > 1 ? "s" : ""}?</p>
          <p className="text-ink-2 mt-0.5 [overflow-wrap:anywhere]">They stop being searchable immediately. Their files, extracted text and any saved answers that quoted them are then removed. {chosen.slice(0, 4).map((d) => d.display_name).join(", ")}{chosen.length > 4 ? ` and ${chosen.length - 4} more` : ""}.</p>
          <div className="mt-2 flex gap-2"><button className="btn btn-sm btn-danger" disabled={busy} onClick={del}>{busy ? "Deleting…" : `Yes, delete ${chosen.length}`}</button><button className="btn btn-sm" onClick={() => setConfirm(false)}>Keep them</button></div>
        </div>)}
      <ul className="mt-3 divide-y divide-rule border-y border-rule max-h-[52vh] overflow-y-auto" aria-label="Documents">
        {!rows.length && <li className="py-10 text-center text-ink-2">{q ? "Nothing matches in names or contents." : docs.length ? "No documents match these filters." : "No documents yet."}</li>}
        {rows.map((d) => { const s = docStatus(d); const h = hitMap.get(d.id); return (
          <li key={d.id} className={`flex items-start gap-3 py-2.5 px-1 ${sel.has(d.id) ? "bg-verdigris-soft/60" : ""}`}>
            <input type="checkbox" className="mt-4 accent-[var(--c-green)] w-4 h-4 shrink-0" checked={sel.has(d.id)} onChange={() => setSel((x) => { const n = new Set(x); n.has(d.id) ? n.delete(d.id) : n.add(d.id); return n; })} aria-label={`Select ${d.display_name}`} />
            <PageThumb url={d.thumb_url} name={d.display_name} busy={s.busy} failed={d.status === "failed"} />
            <div className="min-w-0 flex-1">
              <button id={`m-doc-${d.id}`} className="font-semibold text-left hover:underline truncate max-w-full block" onClick={() => { onOpenDoc(d); }}>{d.display_name}{d.version_no > 1 && <span className="ml-1.5 text-xs font-normal text-ink-3">v{d.version_no}</span>}</button>
              <p className="text-xs text-ink-2 flex flex-wrap items-center gap-x-2"><span className={`dot ${s.dot}`} /><span>{typeOf(d.display_name)}</span><span>{s.text}</span><span>{timeAgo(d.created_at)}</span>{d.size_bytes && d.status !== "ready" ? <span>{fmtBytes(Number(d.size_bytes))}</span> : null}</p>
              {h?.hits.slice(0, 2).map((x) => <p key={x.chunkId} className="mt-1 text-[13px] text-ink-2 leading-snug"><span className="text-xs text-ink-3">p.{x.page} </span><Snippet text={x.snippet} /></p>)}
            </div>
            {d.status === "failed" && <button className="btn btn-sm self-center shrink-0 aria-disabled:opacity-50" aria-disabled={retrying.has(d.id)} aria-label={`Retry reading ${d.display_name}`} onClick={async () => { if (await onRetry(d)) document.getElementById(`m-doc-${d.id}`)?.focus(); }}>{retrying.has(d.id) ? "Retrying…" : "Retry"}</button>}
          </li>); })}
      </ul>
      <p className="mt-2 text-xs text-ink-3">Search finds words anywhere inside your documents, including typos and word forms. Nothing here leaves your account.</p>
    </Modal>
  );
}
