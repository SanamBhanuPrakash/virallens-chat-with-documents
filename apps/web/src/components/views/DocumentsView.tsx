"use client";
// Documents: dense table with search (names and contents), filters, bulk actions and an inspector (#documents in design-lab/v5/focus-soft.html).
import { useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, fmtBytes } from "@/lib/api";
import { useToast } from "@/lib/toast";
import type { Doc, SearchResult } from "@/lib/types";
import type { Point } from "@/lib/summaries";
import { Icon as Glyph } from "../icons";
import { Dialog, errorText, Icon, isBusy, isReady, Panel, plural, progressOf, shortDate, StatusBadge, Tag, typeOf, useWide } from "./common";
import { DocInspector } from "./DocInspector";
import { FolderDialogs, FolderHead, FolderRail, FolderSummaries, type FolderEdit } from "./Folders";

export type DocumentsViewProps = {
  docs: Doc[]; collections: { id: string; name: string }[]; loading: boolean;
  onAsk: (ids: string[]) => void;              // limit questions to these documents and go to chat
  onOpenDoc: (doc: Doc) => void;               // open the document dialog (versions, new version, etc.)
  onOpenPage: (doc: Doc, page: number) => void;// show a page in the source panel
  onChanged: () => unknown;                    // reload documents and folders
  folder: string;                              // "" all, "unfiled", or the open folder's id
  onFolder: (id: string) => void;
  onAskFolder: (id: string) => void;
  onOpenPoint: (doc: Doc, p: Point, versionId: string) => void; // show a summary point's passage
  onUpload: (files: FileList | File[]) => void;
  onNewVersion?: (doc: Doc, file: File) => void; // optional: without it, "New version" opens the document dialog
};
const Snippet = ({ text }: { text: string }) => <>{text.split(/(⟦[^⟧]*⟧)/g).map((s, i) => (s.startsWith("⟦") ? <mark key={i} className="hl">{s.slice(1, -1)}</mark> : <span key={i}>{s}</span>))}</>;

export function DocumentsView({ docs, collections, loading, folder, onFolder, onAskFolder, onOpenPoint, onAsk, onOpenDoc, onOpenPage, onChanged, onUpload, onNewVersion }: DocumentsViewProps) {
  const toast = useToast(); const wide = useWide();
  const [q, setQ] = useState(""); const [type, setType] = useState("all"); const [status, setStatus] = useState("all"); const [sort, setSort] = useState("new");
  const [sel, setSel] = useState<Set<string>>(new Set()); const [openId, setOpenId] = useState<string | null>(null); const [drawer, setDrawer] = useState(false);
  const [hits, setHits] = useState<SearchResult | null>(null); const [search, setSearch] = useState<"" | "busy" | "failed">("");
  const [doomed, setDoomed] = useState<Doc[] | null>(null); const [gone, setGone] = useState<Set<string>>(new Set()); const [moved, setMoved] = useState<Record<string, string | null>>({});
  const [retrying, setRetrying] = useState<string | null>(null);
  const [edit, setEdit] = useState<FolderEdit>(null); const [summing, setSumming] = useState(false);
  const current = collections.find((c) => c.id === folder);
  const picker = useRef<HTMLInputElement>(null); const selAll = useRef<HTMLInputElement>(null);
  const term = q.trim();

  useEffect(() => {
    if (term.length < 2) { setHits(null); setSearch(""); return; }
    let live = true; setSearch("busy");
    const t = setTimeout(() => api<SearchResult>("GET", `search?q=${encodeURIComponent(term)}`)
      .then((r) => { if (live) { setHits(r); setSearch(""); } }).catch(() => { if (live) { setHits(null); setSearch("failed"); } }), 250);
    return () => { live = false; clearTimeout(t); };
  }, [term]);
  useEffect(() => setMoved({}), [docs]);   // the server's list has caught up

  const all = useMemo(() => docs.filter((d) => !gone.has(d.id)).map((d) => (d.id in moved ? { ...d, collection_id: moved[d.id]! } : d)), [docs, gone, moved]);
  const known = useMemo(() => new Set(collections.map((c) => c.id)), [collections]);
  const here = useMemo(() => (!folder ? all : folder === "unfiled" ? all.filter((d) => !d.collection_id || !known.has(d.collection_id)) : all.filter((d) => d.collection_id === folder)), [all, folder, known]);
  useEffect(() => { setSel(new Set()); setOpenId(null); setSumming(false); }, [folder]);   // never act on files that are out of sight
  const hitMap = useMemo(() => new Map((hits?.documents ?? []).map((d) => [d.documentId, d])), [hits]);
  const types = useMemo(() => [...new Set(all.map((d) => typeOf(d.display_name)))].sort(), [all]);
  const rows = useMemo(() => {
    const s = term.toLowerCase(); const contents = s.length >= 2;
    return here.filter((d) => (type === "all" || typeOf(d.display_name) === type)
      && (status === "all" || (status === "ready" ? isReady(d) : status === "processing" ? isBusy(d) : d.status === status))
      && (!s || d.display_name.toLowerCase().includes(s) || (contents && hitMap.has(d.id))))
      .sort((a, b) => sort === "name" ? a.display_name.localeCompare(b.display_name) : sort === "size" ? Number(b.size_bytes ?? 0) - Number(a.size_bytes ?? 0) : +new Date(b.created_at) - +new Date(a.created_at));
  }, [here, term, type, status, sort, hitMap]);

  const chosen = all.filter((d) => sel.has(d.id));
  const picked = rows.filter((d) => sel.has(d.id)).length; const allPicked = rows.length > 0 && picked === rows.length;
  useEffect(() => { if (selAll.current) selAll.current.indeterminate = picked > 0 && !allPicked; });
  const filtered = !!term || type !== "all" || status !== "all";
  const clear = () => { setQ(""); setType("all"); setStatus("all"); };
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const open = here.find((d) => d.id === openId) ?? (wide ? rows[0] : undefined);
  const show = (d: Doc) => { setOpenId(d.id); setDrawer(true); };

  const pick = () => picker.current?.click();
  const remove = async (list: Doc[]) => {
    setDoomed(null); const ids = list.map((d) => d.id); const what = list.length === 1 ? `“${list[0]!.display_name}”` : `${list.length} documents`;
    setGone((s) => new Set([...s, ...ids])); setSel((s) => new Set([...s].filter((id) => !ids.includes(id)))); setDrawer(false);
    try {
      if (ids.length === 1) await api("DELETE", `documents/${ids[0]}`); else await api("POST", "documents/bulk-delete", { ids });
      toast(`Deleted ${what}. Files and text are being removed.`, { tone: "ok" });
    } catch {
      setGone((s) => new Set([...s].filter((id) => !ids.includes(id))));
      toast(`Couldn't delete ${what}. Try again.`, { tone: "bad" });
    }
    onChanged();   // on partial failure this shows what is really left
  };
  const move = async (ids: string[], collectionId: string | null) => {
    setMoved((m) => ({ ...m, ...Object.fromEntries(ids.map((id) => [id, collectionId])) }));
    try { await api("POST", "documents/bulk-collection", { ids, collectionId }); toast(`${plural(ids.length, "file")} moved to ${collectionId ? "the folder" : "Unfiled"}`, { tone: "ok" }); setSel(new Set()); }
    catch { setMoved({}); toast("Couldn't move the files. Try again.", { tone: "bad" }); }
    onChanged();
  };
  const retry = async (d: Doc) => {
    if (retrying) return; setRetrying(d.id);
    try { await api("POST", `documents/${d.id}/retry`); toast(`Reading “${d.display_name}” again`, { tone: "ok" }); }
    catch (e) { toast(e instanceof ApiError ? e.message : "Couldn't retry. Try again.", { tone: "bad" }); }
    onChanged(); setRetrying(null);
  };

  const ready = all.filter(isReady).length;
  return <div className="work v-work" tabIndex={0} role="region" aria-label="Library">
    <div className="work-head">
      <div><h1 id="page-title" tabIndex={-1}>Documents</h1><p>{loading ? "Loading your documents…" : `${plural(all.length, "document")}, ${ready} ready to ask about. A new version replaces the old one.`}</p></div>
      <button type="button" className="btn btn-primary" onClick={pick}><Icon n="upload" s={16} /> Upload</button>
      <input ref={picker} type="file" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; if (f.length) onUpload(f); e.target.value = ""; }} />
    </div>
    <FolderRail folders={collections} docs={all} current={folder} onOpen={onFolder} onNew={() => setEdit({ kind: "create" })} />
    {current && <FolderHead folder={current} files={here} onAsk={() => onAskFolder(current.id)} onUpload={pick} onSummarise={() => setSumming(true)} onEdit={setEdit} />}
    <div className="toolbar">
      <div className="search"><Icon n="search" s={17} /><label className="sr-only" htmlFor="v-q">Search names and contents</label>
        <input id="v-q" className="field" type="search" placeholder="Search names and contents" autoComplete="off" maxLength={120} value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <select className="field" aria-label="Filter by type" value={type} onChange={(e) => setType(e.target.value)}><option value="all">All types</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
      <select className="field" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="all">Any status</option><option value="ready">Ready</option><option value="processing">Reading</option><option value="failed">Failed</option></select>
      <select className="field" aria-label="Sort by" value={sort} onChange={(e) => setSort(e.target.value)}><option value="new">Newest first</option><option value="name">Name</option><option value="size">Largest first</option></select>
    </div>
    <p className="sr-only" role="status">{loading ? "" : search === "busy" ? "Searching inside your documents" : filtered ? `${plural(rows.length, "document")} shown` : ""}</p>
    {search === "failed" && <p className="fmsg is-error" role="alert">Searching inside documents failed, so only names are matched.</p>}

    <div className="v-table">
      {sel.size > 0 && <div className="bulk v-bulk" role="group" aria-label="Actions for selected documents">
        <span aria-live="polite">{sel.size}<em> selected</em></span>
        <button type="button" className="btn btn-sm" disabled={!chosen.some(isReady)} title="Ask only the selected documents" onClick={() => onAsk(chosen.filter(isReady).map((d) => d.id))}><Icon n="chat" s={15} /><em> Ask</em></button>
        <select className="field v-mini" aria-label="Move selected files to a folder" value="" onChange={(e) => { const v = e.target.value; if (v === "new") setEdit({ kind: "create", move: [...sel] }); else if (v) move([...sel], v === "none" ? null : v); }}><option value="">Move to…</option>{collections.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}{collections.length > 0 && <option value="none">Unfiled</option>}<option value="new">New folder…</option></select>
        <button type="button" className="btn btn-sm btn-danger" title="Delete selected" onClick={() => setDoomed(chosen)}><Icon n="trash" s={15} /><em> Delete</em></button>
        <button type="button" className="icon-btn" aria-label="Clear selection" title="Clear selection" onClick={() => { setSel(new Set()); selAll.current?.focus(); }}><Icon n="x" /></button>
      </div>}
      <div className="table-wrap">
        <table className="grid" aria-label="Documents" aria-busy={loading}>
          <thead><tr>
            <th className="c-check" scope="col"><input ref={selAll} type="checkbox" aria-label="Select all shown documents" disabled={!rows.length} checked={allPicked} onChange={() => setSel((s) => { const n = new Set(s); rows.forEach((d) => (allPicked ? n.delete(d.id) : n.add(d.id))); return n; })} /></th>
            <th className="c-name" scope="col">Name</th><th className="c-ver" scope="col">Version</th><th className="c-len" scope="col">Pages</th><th className="c-status" scope="col">Status</th><th className="c-up" scope="col">Added</th></tr></thead>
          <tbody>
            {loading && [0, 1, 2, 3, 4].map((i) => <tr key={i} aria-hidden="true"><td className="c-check" /><td className="c-name"><div className="fname"><span className="tag v-sk" /><div className="v-grow"><span className="v-sk v-sk-l" /><span className="v-sk v-sk-s" /></div></div></td><td className="c-ver" /><td className="c-len" /><td className="c-status"><span className="v-sk v-sk-s" /></td><td className="c-up" /></tr>)}
            {!loading && rows.map((d) => {
              const snips = hitMap.get(d.id)?.hits.slice(0, 2) ?? [];
              const note = d.status === "failed" ? errorText(d.error_code, d.error_message) : isBusy(d) ? progressOf(d)?.text ?? "Waiting to be read" : d.status === "ready_with_warnings" ? "Read with warnings" : "";
              const isOpen = open?.id === d.id && (wide || drawer);
              return <tr key={d.id} className={`${sel.has(d.id) ? "is-sel " : ""}${isOpen ? "is-open" : ""}`} onClick={(e) => { if ((e.target as Element).closest("button,input,a")) return; (e.currentTarget.querySelector(".rowbtn") as HTMLElement).focus(); show(d); }}>
                <td className="c-check"><input type="checkbox" checked={sel.has(d.id)} onChange={() => toggle(d.id)} aria-label={`Select ${d.display_name}`} /></td>
                <td className="c-name"><div className="fname"><Tag name={d.display_name} /><div>
                  <button type="button" className="rowbtn" aria-current={isOpen ? "true" : undefined} onClick={() => show(d)}>{d.display_name}</button>
                  {snips.map((h) => <button type="button" key={h.chunkId} className="snip v-snip" onClick={() => onOpenPage(d, h.page)}><span className="snip-page">p.{h.page}</span><Snippet text={h.snippet} /></button>)}
                  {!folder && d.collection_id && known.has(d.collection_id) && <p className="meta in-folder"><Glyph name="folder" size={13} /><span className="sr-only">In folder </span>{collections.find((c) => c.id === d.collection_id)!.name}</p>}
                  {note && <p className={`meta${d.status === "failed" ? " is-bad" : ""}`}>{note}</p>}
                  <p className="meta m-only">{isReady(d) ? "Ready · " : ""}v{d.version_no}{d.page_count ? ` · ${plural(d.page_count, "page")}` : ""}{d.size_bytes != null ? ` · ${fmtBytes(Number(d.size_bytes))}` : ""}</p>
                </div></div></td>
                <td className="c-ver">v{d.version_no}</td><td className="c-len">{d.page_count || "–"}</td><td className="c-status"><StatusBadge doc={d} /></td><td className="c-up">{shortDate(d.created_at)}</td>
              </tr>;
            })}
          </tbody>
        </table>
        {!loading && !rows.length && <div className="empty"><strong>{!all.length ? "No documents yet" : !here.length ? (current ? "This folder is empty" : "Every file is in a folder") : search === "busy" ? "Searching inside your documents…" : "No documents match"}</strong>
          {!all.length ? "Upload a file to start asking questions." : !here.length ? (current ? "Upload into it, or select files elsewhere and move them here." : "Nothing is waiting to be filed.") : search === "busy" ? "" : "Try a different word, or clear the filters."}<br />
          {search !== "busy" && (here.length || !all.length || current) && <button type="button" className="btn btn-sm" onClick={here.length ? clear : pick}>{here.length ? "Clear search and filters" : "Upload files"}</button>}</div>}
      </div>
    </div>

    {(wide ? loading || !!open : drawer && !!open) && <Panel label="Document details" drawer={!wide} onClose={() => setDrawer(false)}>
      {open ? <DocInspector key={open.id} doc={open} collections={collections} collectionId={open.collection_id} retrying={retrying === open.id}
        onClose={() => setDrawer(false)} onDelete={() => setDoomed([open])} onRetry={() => retry(open)} onMove={(c) => move([open.id], c)} onOpenDoc={onOpenDoc} onOpenPage={(d, n) => { setDrawer(false); onOpenPage(d, n); }} onOpenPoint={(d, p, v) => { setDrawer(false); onOpenPoint(d, p, v); }} onNewVersion={onNewVersion} />
        : <div className="insp-body" aria-hidden="true"><div className="skeleton"><i /><i /><i /></div></div>}
    </Panel>}

    {edit && <FolderDialogs edit={edit} onClose={() => setEdit(null)} onChanged={onChanged} onOpen={onFolder} onMove={move} />}
    {summing && current && <FolderSummaries folder={current} files={here} onClose={() => setSumming(false)} onOpen={onOpenPoint} />}

    {doomed && <Dialog title={doomed.length === 1 ? `Delete “${doomed[0]!.display_name}”?` : `Delete ${doomed.length} documents?`} confirm={doomed.length === 1 ? "Delete document" : `Delete ${doomed.length} documents`} onClose={() => setDoomed(null)} onConfirm={() => remove(doomed)}>
      {doomed.length > 1 && <ul className="modal-list" tabIndex={0} aria-label="Documents to delete">{doomed.map((d) => <li key={d.id}><Icon n="file" s={16} /><span>{d.display_name}</span></li>)}</ul>}
      <p>{doomed.length === 1 ? "The file, its text and every version are erased. Answers that cited it are removed." : "The files, their text and every version are erased. Answers that cited them are removed."} <strong>This cannot be undone.</strong></p>
    </Dialog>}
  </div>;
}
