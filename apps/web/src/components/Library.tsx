"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import type { Doc, Conv, SearchHit, SearchResult } from "@/lib/types";
import { ERR_TEXT } from "@/lib/types";
import { api, fmtBytes, timeAgo } from "@/lib/api";
import type { UpItem } from "@/lib/useUploads";
import { ACCEPT } from "@/lib/upload";
import { PageThumb } from "./PageThumb";
import { tabKeys } from "@/lib/tabKeys";
import { EmptyLibraryArt } from "./art";
import { ConversationRow } from "./ConversationRow";

type Prog = { stage: "reading" | "ocr" | "indexing"; done: number; total: number } | undefined;
export function progressOf(d: Doc): { text: string; frac: number } | null {
  const p: Prog = d.diagnostics?.progress; if (!p || !p.total) return null;
  const t = Math.max(1, p.total);
  if (p.stage === "indexing") return { text: `Indexing ${p.done} of ${p.total} passages`, frac: 0.5 + 0.5 * (p.done / t) };
  if (p.stage === "ocr") return { text: `Reading scanned page ${p.done} of ${p.total} with OCR`, frac: 0.3 + 0.2 * (p.done / t) };
  return { text: `Reading page ${p.done} of ${p.total}`, frac: 0.3 * (p.done / t) };
}
export function docStatus(d: Doc) {
  if (d.status === "processing" || d.status === "uploading") { const p = progressOf(d); return { dot: "dot-busy", text: p?.text ?? "Waiting to be read…", frac: p?.frac ?? 0.02, busy: true }; }
  if (d.status === "ready") return { dot: "dot-ok", text: `${d.page_count ?? "?"} page${d.page_count === 1 ? "" : "s"} · ${fmtBytes(Number(d.size_bytes ?? 0))}`, frac: 1, busy: false };
  if (d.status === "ready_with_warnings") return { dot: "dot-warn", text: "Ready, with warnings", frac: 1, busy: false };
  if (d.status === "failed") return { dot: "dot-bad", text: ERR_TEXT[d.error_code ?? ""] ?? d.error_message ?? "Processing failed", frac: 1, busy: false };
  return { dot: "", text: d.status, frac: 1, busy: false };
}
type Props = {
  docs: Doc[]; convs: Conv[]; activeConv: string | null; uploads: UpItem[]; selected: Set<string>; loading: boolean; loadFailed: boolean; onReload: () => void;
  collections: { id: string; name: string; documents: number }[]; collection: string | null; onCollection: (id: string | null) => void; onCreateCollection: (name: string) => void;
  onSelect: (id: string) => void; onOpenDoc: (d: Doc) => void; onFiles: (f: File[]) => void; onCancelUpload: (id: string) => void; onDismissUpload: (id: string) => void;
  retrying: Set<string>; onRetryDoc: (d: Doc) => Promise<boolean>; onUploadAnyway: (id: string) => void; onRenameConv: (id: string, title: string) => Promise<void>; onExportConv: (id: string) => Promise<void>;
  onNewChat: () => void; onOpenConv: (id: string) => void; onDeleteConv: (id: string) => void; onSamples: () => void; onSearchHit: (h: SearchHit, query: string) => void; onOpenName: (documentId: string) => void;
};
export function Library(p: Props) {
  const [tab, setTab] = useState<"docs" | "chats">("docs"); const [drag, setDrag] = useState(false); const [q, setQ] = useState(""); const [adding, setAdding] = useState(false); const [cname, setCname] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const docs = p.docs.filter((d) => d.display_name.toLowerCase().includes(q.toLowerCase()) && (!p.collection || d.collection_id === p.collection));
  const duplicates = p.uploads.filter((u) => u.phase === "duplicate").length;
  useEffect(() => { if (duplicates) setTab("docs"); }, [duplicates]);   // the choice must be on screen
  // the Retry button goes away once the document is queued: keep focus on its row instead of dropping it to the page
  const retry = async (d: Doc) => { if (await p.onRetryDoc(d)) document.getElementById(`doc-${d.id}`)?.focus(); };
  return (
    <div className="h-full flex flex-col min-h-0 relative" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={(e) => { if (e.currentTarget === e.target) setDrag(false); }} onDrop={(e) => { e.preventDefault(); setDrag(false); p.onFiles([...e.dataTransfer.files]); }}>
      <LayoutGroup id="lib-tabs">
        <div role="tablist" aria-label="Library" className="flex rule-b px-3 pt-2 gap-1">
          {(["docs", "chats"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} onClick={() => setTab(t)} onKeyDown={tabKeys} className={`relative px-3 py-2.5 text-sm font-semibold ${tab === t ? "text-ink" : "text-ink-3 hover:text-ink"}`}>
              {t === "docs" ? `Documents ${p.docs.length ? `· ${p.docs.length}` : ""}` : `Conversations ${p.convs.length ? `· ${p.convs.length}` : ""}`}
              {tab === t && <motion.span layoutId="tab-underline" className="absolute left-2 right-2 -bottom-px h-0.5 bg-verdigris rounded-full" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
            </button>))}
        </div>
      </LayoutGroup>

      {tab === "docs" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-3 space-y-2.5">
            <button className="btn btn-primary w-full !min-h-10 group !justify-between !pr-1.5" onClick={() => input.current?.click()}><span className="pl-2">Upload documents</span><span className="grid place-items-center w-7 h-7 rounded-full bg-black/15 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:-translate-y-0.5" aria-hidden>↑</span></button>
            <input id="lib-upload" ref={input} type="file" multiple accept={ACCEPT} className="sr-only" aria-label="Choose files to upload" onChange={(e) => { p.onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
            {(p.docs.length > 0 || q) && <input type="search" className="field !min-h-9 !rounded-full" placeholder="Search names and contents" aria-label="Search documents by name or by what is inside them" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />}
            {(p.collections.length > 0 || adding) && (
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Collections">
                <button className={`btn btn-sm ${!p.collection ? "!bg-ink !text-paper !border-ink" : ""}`} aria-pressed={!p.collection} onClick={() => p.onCollection(null)}>All</button>
                {p.collections.map((c) => <button key={c.id} className={`btn btn-sm ${p.collection === c.id ? "!bg-ink !text-paper !border-ink" : ""}`} aria-pressed={p.collection === c.id} onClick={() => p.onCollection(p.collection === c.id ? null : c.id)}>{c.name}<span className="opacity-75">{c.documents}</span></button>)}
              </div>)}
            {adding ? (
              <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (cname.trim()) { p.onCreateCollection(cname.trim()); setCname(""); setAdding(false); } }}>
                <input autoFocus className="field !min-h-9 !rounded-full" placeholder="Collection name" aria-label="Collection name" maxLength={80} value={cname} onChange={(e) => setCname(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
                <button className="btn btn-sm btn-primary">Add</button></form>
            ) : p.docs.length > 0 && <button className="text-xs text-ink-3 hover:text-ink underline" onClick={() => setAdding(true)}>New collection</button>}
          </div>

          <div aria-live="polite" className="px-3 space-y-2 max-h-[45%] overflow-y-auto shrink-0">
            <AnimatePresence initial={false}>{p.uploads.map((u) => (
              <motion.div key={u.id} layout initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="rounded-xl border border-rule bg-paper p-2.5 text-sm">
                <div className="flex justify-between gap-2"><span className="truncate font-medium">{u.name}</span>
                  {u.phase === "error" ? <button className="text-xs underline" onClick={() => p.onDismissUpload(u.id)}>Dismiss</button> : u.phase === "uploading" ? <button className="text-xs underline" onClick={() => p.onCancelUpload(u.id)}>Cancel</button> : null}</div>
                <div className="text-xs text-ink-3 mt-0.5">{u.phase === "hashing" ? "Fingerprinting the file…" : u.phase === "uploading" ? `Sending straight to private storage · ${Math.round(u.progress * 100)}%` : u.phase === "verifying" ? "Verifying bytes and checksum…" : u.phase === "waiting" ? "Waiting for your choice…" : u.phase === "done" ? "Stored. Reading it now." : u.phase === "duplicate" ? "" : <span className="text-danger">{u.error}</span>}</div>
                {u.phase === "duplicate" && u.duplicate && <div>
                  <p className="text-ink-2 [overflow-wrap:anywhere]"><strong className="text-ink">Already in your library.</strong> This exact file is saved{u.duplicate.name === u.name ? "" : <> as “{u.duplicate.name}”</>}, so nothing was uploaded.</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button className="btn btn-sm btn-primary" aria-label={`Open it: ${u.duplicate.name}`} onClick={() => { p.onDismissUpload(u.id); p.onOpenName(u.duplicate!.documentId); }}>Open it</button>
                    <button className="btn btn-sm" aria-label={`Upload anyway: ${u.name}, as a separate document`} onClick={() => p.onUploadAnyway(u.id)}>Upload anyway</button>
                    <button className="btn btn-sm btn-ghost" aria-label={`Dismiss the notice about ${u.name}`} onClick={() => p.onDismissUpload(u.id)}>Dismiss</button>
                  </div></div>}
                {(u.phase === "uploading" || u.phase === "verifying") && <div className="h-1 bg-rule rounded-full mt-2 overflow-hidden" role="progressbar" aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${u.name}`}><div className="h-1 bg-verdigris rounded-full origin-left transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)]" style={{ transform: `scaleX(${u.progress})`, width: "100%" }} /></div>}
              </motion.div>))}</AnimatePresence>
          </div>

          <ul className="flex-1 min-h-0 scroll-y px-2 py-2">
            {q.trim().length >= 2 && <SearchResults q={q.trim()} onHit={p.onSearchHit} onOpenName={p.onOpenName} />}
            {p.loading && [0, 1, 2].map((i) => <li key={i} className="flex gap-3 px-2 py-3 animate-pulse"><div className="w-[42px] h-[56px] rounded bg-rule" /><div className="flex-1 space-y-2 pt-1"><div className="h-3 rounded bg-rule w-3/4" /><div className="h-2.5 rounded bg-rule w-1/2" /></div></li>)}
            {!p.loading && p.loadFailed && !p.docs.length && <li role="alert" className="px-4 py-8 text-center text-sm"><p className="text-danger">Couldn't load your documents. Nothing has been deleted.</p><button className="btn btn-sm mt-3" onClick={p.onReload}>Try again</button></li>}
            {!p.loading && !p.loadFailed && !p.docs.length && !p.uploads.length && (
              <li className="px-4 pt-6 pb-4 text-center">
                <EmptyLibraryArt className="w-44 mx-auto" />
                <p className="font-display text-xl font-bold mt-2">Your library is empty</p>
                <p className="hand text-2xl text-ink-2 -rotate-2 mt-1">drop a contract here</p>
                <p className="mt-2 text-sm text-ink-2">PDFs, Office files, spreadsheets, images, text and code. Or try it with sample documents first:</p>
                <button className="btn mt-3" onClick={p.onSamples}>Load sample documents</button>
              </li>)}
            {!p.loading && p.docs.length > 0 && !docs.length && q.trim().length < 2 && <li className="px-3 py-8 text-sm text-ink-2 text-center">{q ? "No document name matches." : "No documents in this collection yet."}</li>}
            <AnimatePresence initial={false}>{docs.map((d) => { const s = docStatus(d); const ready = d.status === "ready" || d.status === "ready_with_warnings"; return (
              <motion.li layout key={d.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ type: "spring", stiffness: 380, damping: 34 }}
                className="group flex items-start gap-2.5 rounded-xl px-2 py-2.5 hover:bg-paper transition-colors">
                <input type="checkbox" className="mt-4 accent-[var(--c-green)] shrink-0" disabled={!ready} checked={p.selected.has(d.id)} onChange={() => p.onSelect(d.id)} aria-label={`Limit questions to ${d.display_name}`} />
                <button id={`doc-${d.id}`} className="flex-1 min-w-0 text-left flex gap-3" onClick={() => p.onOpenDoc(d)}>
                  <PageThumb url={d.thumb_url} name={d.display_name} busy={s.busy} failed={d.status === "failed"} />
                  <span className="min-w-0 flex-1 pt-0.5">
                    <span className="block truncate font-semibold leading-tight">{d.display_name}{d.version_no > 1 && <span className="ml-1.5 text-xs font-medium text-ink-3">v{d.version_no}</span>}</span>
                    <span className="flex items-center gap-1.5 text-xs text-ink-2 mt-1"><span className={`dot ${s.dot}`} /><span className={d.status === "failed" ? "line-clamp-2" : "truncate"} title={s.text}>{s.text}</span></span>
                    {s.busy && <span className="block h-[3px] bg-rule rounded-full mt-1.5 overflow-hidden"><span className="block h-full bg-mark rounded-full origin-left transition-transform duration-700 ease-[cubic-bezier(0.32,0.72,0,1)]" style={{ transform: `scaleX(${s.frac})` }} /></span>}
                  </span>
                </button>
                {d.status === "failed" && <button className="btn btn-sm self-center shrink-0 aria-disabled:opacity-50" aria-disabled={p.retrying.has(d.id)} aria-label={`Retry reading ${d.display_name}`} onClick={() => retry(d)}>{p.retrying.has(d.id) ? "Retrying…" : "Retry"}</button>}
              </motion.li>); })}</AnimatePresence>
          </ul>
          {p.selected.size > 0 && <div className="rule-t px-3 py-2 text-xs text-ink-2">Questions will only use the {p.selected.size} selected document{p.selected.size > 1 ? "s" : ""}.</div>}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-3"><button className="btn w-full" onClick={p.onNewChat}>New conversation</button></div>
          <ul className="flex-1 scroll-y px-2 pb-2">
            {!p.convs.length && <li className="px-3 py-8 text-sm text-ink-2 text-center"><p className="hand text-2xl -rotate-2">nothing asked yet</p><p className="mt-1">Your questions and their verified answers are kept here.</p></li>}
            {p.convs.map((c) => <ConversationRow key={c.id} c={c} active={p.activeConv === c.id} onOpen={() => p.onOpenConv(c.id)} onDelete={() => p.onDeleteConv(c.id)} onRename={(title) => p.onRenameConv(c.id, title)} onExport={() => p.onExportConv(c.id)} />)}
          </ul>
        </div>)}

      <AnimatePresence>{drag && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="absolute inset-2 z-20 rounded-2xl border-2 border-dashed border-verdigris bg-surface/92 grid place-items-center text-center pointer-events-none">
          <div><EmptyLibraryArt className="w-40 mx-auto" /><p className="font-display text-xl font-bold">Release to upload</p><p className="text-sm text-ink-2">Files go straight to private storage.</p></div>
        </motion.div>)}</AnimatePresence>
    </div>
  );
}

function Snippet({ text }: { text: string }) {
  const parts = text.split(/(⟦[^⟧]*⟧)/g);
  return <>{parts.map((s, i) => (s.startsWith("⟦") ? <mark key={i} className="hl">{s.slice(1, -1)}</mark> : <span key={i}>{s}</span>))}</>;
}
/** "Found inside documents": debounced lexical search (stemmed, typo-tolerant). Snippets are plain text with match markers; never HTML. */
function SearchResults({ q, onHit, onOpenName }: { q: string; onHit: (h: SearchHit, q: string) => void; onOpenName: (id: string) => void }) {
  const [res, setRes] = useState<SearchResult | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true; setBusy(true); setErr(false);
    const t = setTimeout(() => { api<SearchResult>("GET", `search?q=${encodeURIComponent(q)}`).then((r) => { if (live) { setRes(r); setBusy(false); } }).catch(() => { if (live) { setErr(true); setBusy(false); } }); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);
  return (
    <li className="px-2 pb-3" aria-live="polite">
      <p className="text-xs font-semibold text-ink-3 px-1 py-1">{busy && !res ? "Searching inside your documents…" : err ? "Search failed. Try again." : res && res.documents.length ? `Found in ${res.documents.length} document${res.documents.length > 1 ? "s" : ""}` : "Nothing found inside your documents"}</p>
      <ul className="space-y-2">
        {res?.documents.map((d) => (
          <li key={d.documentId} className="rounded-xl border border-rule bg-paper/60 p-2.5">
            <button className="text-left font-semibold text-sm hover:underline max-w-full [overflow-wrap:anywhere]" onClick={() => (d.hits[0] ? onHit(d.hits[0], q) : onOpenName(d.documentId))}>{d.name}{d.nameMatch && <span className="ml-1.5 text-xs font-normal text-ink-3">name matches</span>}</button>
            {d.hits.map((h) => (
              <button key={h.chunkId} className="mt-1.5 block w-full text-left text-[13px] leading-snug text-ink-2 hover:text-ink" onClick={() => onHit(h, q)}>
                <span className="text-xs text-ink-3">{h.kind === "table" ? "table, " : ""}p.{h.page}{h.pageEnd > h.page ? `–${h.pageEnd}` : ""}  </span><Snippet text={h.snippet} />
              </button>))}
          </li>))}
      </ul>
    </li>
  );
}
