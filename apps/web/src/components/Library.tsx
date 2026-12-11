"use client";
import { useRef, useState } from "react";
import type { Doc, Conv } from "@/lib/types";
import { ERR_TEXT } from "@/lib/types";
import { fmtBytes, timeAgo } from "@/lib/api";
import type { UpItem } from "@/lib/useUploads";

export function docStatus(d: Doc) {
  if (d.status === "processing" || d.status === "uploading") return { dot: "dot-busy", text: "Reading and indexing…" };
  if (d.status === "ready") return { dot: "dot-ok", text: `${d.page_count ?? "?"} page${d.page_count === 1 ? "" : "s"} · ${fmtBytes(Number(d.size_bytes ?? 0))}` };
  if (d.status === "ready_with_warnings") return { dot: "dot-warn", text: "Ready, with warnings" };
  if (d.status === "failed") return { dot: "dot-bad", text: ERR_TEXT[d.error_code ?? ""] ?? d.error_message ?? "Processing failed" };
  return { dot: "", text: d.status };
}
type Props = {
  docs: Doc[]; convs: Conv[]; activeConv: string | null; uploads: UpItem[]; selected: Set<string>;
  onSelect: (id: string) => void; onOpenDoc: (d: Doc) => void; onFiles: (f: File[]) => void; onCancelUpload: (id: string) => void; onDismissUpload: (id: string) => void;
  onNewChat: () => void; onOpenConv: (id: string) => void; onDeleteConv: (id: string) => void; loading: boolean;
};
export function Library(p: Props) {
  const [tab, setTab] = useState<"docs" | "chats">("docs"); const [drag, setDrag] = useState(false); const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const docs = p.docs.filter((d) => d.display_name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="h-full flex flex-col min-h-0" onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); p.onFiles([...e.dataTransfer.files]); }}>
      <div role="tablist" aria-label="Library" className="flex rule-b px-2 pt-2 gap-1">
        {(["docs", "chats"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`px-3 py-2 text-sm font-medium border-b-2 -mb-px ${tab === t ? "border-verdigris text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}>
            {t === "docs" ? `Documents (${p.docs.length})` : `Conversations (${p.convs.length})`}</button>))}
      </div>
      {tab === "docs" ? (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-3 space-y-2">
            <button className="btn btn-primary w-full" onClick={() => input.current?.click()}>Upload documents</button>
            <input ref={input} type="file" multiple accept=".pdf,.txt,.md,.markdown,application/pdf,text/plain,text/markdown" className="sr-only" aria-label="Choose files to upload" onChange={(e) => { p.onFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
            <p className="text-xs text-ink-3">PDF, TXT or Markdown, up to 25 MB each. You can also drop files here.</p>
            {p.docs.length > 4 && <input className="field" placeholder="Filter documents" aria-label="Filter documents" value={q} onChange={(e) => setQ(e.target.value)} />}
          </div>
          <div aria-live="polite" className="px-3 space-y-2">
            {p.uploads.map((u) => (
              <div key={u.id} className="rounded-md border border-rule p-2 text-sm">
                <div className="flex justify-between gap-2"><span className="truncate font-medium">{u.name}</span>
                  {u.phase === "error" ? <button className="text-xs underline" onClick={() => p.onDismissUpload(u.id)}>Dismiss</button> : u.phase === "uploading" ? <button className="text-xs underline" onClick={() => p.onCancelUpload(u.id)}>Cancel</button> : null}</div>
                <div className="text-xs text-ink-3 mt-0.5">{u.phase === "hashing" ? "Preparing…" : u.phase === "uploading" ? `Uploading ${Math.round(u.progress * 100)}%` : u.phase === "verifying" ? "Checking the file…" : u.phase === "waiting" ? "Waiting for your choice…" : u.phase === "done" ? "Uploaded. Now reading it." : <span className="text-danger">{u.error}</span>}</div>
                {u.phase === "uploading" && <div className="h-1 bg-sunk rounded mt-1.5" role="progressbar" aria-valuenow={Math.round(u.progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${u.name}`}><div className="h-1 bg-verdigris rounded" style={{ width: `${u.progress * 100}%` }} /></div>}
              </div>))}
          </div>
          <ul className={`flex-1 min-h-0 scroll-y px-2 py-2 ${drag ? "outline-2 outline-dashed outline-verdigris -outline-offset-4" : ""}`}>
            {p.loading && <li className="px-2 py-4 text-sm text-ink-3">Loading your documents…</li>}
            {!p.loading && !p.docs.length && !p.uploads.length && <li className="px-3 py-8 text-sm text-ink-2"><p className="font-display text-lg text-ink">Nothing here yet</p><p className="mt-1">Upload a contract, policy or report. Once it's read, ask a question and check the answer against the page.</p></li>}
            {docs.map((d) => { const s = docStatus(d); const ready = d.status === "ready" || d.status === "ready_with_warnings"; return (
              <li key={d.id} className="group flex items-start gap-2 rounded-md px-2 py-2 hover:bg-paper">
                <input type="checkbox" className="mt-1.5 accent-[var(--color-verdigris)]" disabled={!ready} checked={p.selected.has(d.id)} onChange={() => p.onSelect(d.id)} aria-label={`Limit questions to ${d.display_name}`} />
                <button className="flex-1 min-w-0 text-left" onClick={() => p.onOpenDoc(d)}>
                  <span className="block truncate font-medium">{d.display_name}{d.version_no > 1 && <span className="ml-1.5 text-xs font-normal text-ink-3">v{d.version_no}</span>}</span>
                  <span className="flex items-center gap-1.5 text-xs text-ink-2 mt-0.5"><span className={`dot ${s.dot}`} /><span className="truncate">{s.text}</span></span>
                </button>
              </li>); })}
          </ul>
          {p.selected.size > 0 && <div className="rule-t px-3 py-2 text-xs text-ink-2">Questions will only use the {p.selected.size} selected document{p.selected.size > 1 ? "s" : ""}.</div>}
        </div>
      ) : (
        <div className="flex-1 min-h-0 flex flex-col">
          <div className="p-3"><button className="btn w-full" onClick={p.onNewChat}>New conversation</button></div>
          <ul className="flex-1 scroll-y px-2 pb-2">
            {!p.convs.length && <li className="px-3 py-6 text-sm text-ink-2">Your conversations will appear here.</li>}
            {p.convs.map((c) => (
              <li key={c.id} className={`flex items-center gap-1 rounded-md px-2 ${p.activeConv === c.id ? "bg-verdigris-soft" : "hover:bg-paper"}`}>
                <button className="flex-1 min-w-0 text-left py-2" onClick={() => p.onOpenConv(c.id)}><span className="block truncate text-sm font-medium">{c.title}</span><span className="text-xs text-ink-3">{timeAgo(c.updated_at)}</span></button>
                <button className="btn btn-ghost btn-sm" aria-label={`Delete conversation ${c.title}`} onClick={() => p.onDeleteConv(c.id)}>Delete</button>
              </li>))}
          </ul>
        </div>)}
    </div>
  );
}
