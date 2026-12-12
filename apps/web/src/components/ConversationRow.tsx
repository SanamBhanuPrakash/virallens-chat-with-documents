"use client";
import { useEffect, useRef, useState } from "react";
import { timeAgo } from "@/lib/api";
import type { Conv } from "@/lib/types";

type Props = { c: Conv; active: boolean; onOpen: () => void; onDelete: () => void; onRename: (title: string) => Promise<void>; onExport: () => Promise<void> };
export function ConversationRow({ c, active, onOpen, onDelete, onRename, onExport }: Props) {
  const [editing, setEditing] = useState(false); const [title, setTitle] = useState(c.title); const [exporting, setExporting] = useState(false);
  const renameButton = useRef<HTMLButtonElement>(null); const refocus = useRef(false);
  const open = useRef(false);   // Enter closes the editor, which also blurs it: finish only once
  const start = () => { setTitle(c.title); open.current = true; setEditing(true); };
  const finish = (save: boolean, viaKeyboard: boolean) => {
    if (!open.current) return; open.current = false; refocus.current = viaKeyboard; setEditing(false);
    const next = title.replace(/\s+/g, " ").trim();
    if (save && next && next !== c.title) onRename(next);
  };
  useEffect(() => { if (!editing && refocus.current) { refocus.current = false; renameButton.current?.focus(); } }, [editing]);
  return (
    <li className={`rounded-xl px-2 ${active ? "bg-verdigris-soft" : "hover:bg-paper"}`}>
      {editing ? (
        <form className="py-2" onSubmit={(e) => { e.preventDefault(); finish(true, true); }}>
          <input autoFocus onFocus={(e) => e.target.select()} className="field !min-h-9 text-sm font-semibold" aria-label={`New name for conversation ${c.title}`} aria-describedby={`rename-${c.id}`} maxLength={80} value={title}
            onChange={(e) => setTitle(e.target.value)} onBlur={() => finish(true, false)} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); } }} />
          <p id={`rename-${c.id}`} className="mt-1 text-xs text-ink-3">Enter saves, Esc cancels.</p>
        </form>
      ) : (<>
        <button className="block w-full min-w-0 text-left pt-2.5" aria-current={active ? "true" : undefined} onClick={onOpen}><span className="block truncate text-sm font-semibold">{c.title}</span></button>
        <div className="flex items-center gap-0.5 pb-1">
          <span className="text-xs text-ink-3 mr-auto whitespace-nowrap">{timeAgo(c.updated_at)}</span>
          <button ref={renameButton} className="btn btn-ghost btn-sm !px-2" aria-label={`Rename conversation ${c.title}`} onClick={start}>Rename</button>
          <button className="btn btn-ghost btn-sm !px-2 aria-disabled:opacity-50" aria-disabled={exporting} aria-label={`Export conversation ${c.title} as Markdown`} onClick={async () => { if (exporting) return; setExporting(true); await onExport(); setExporting(false); }}>{exporting ? "Exporting…" : "Export"}</button>
          <button className="btn btn-ghost btn-sm !px-2" aria-label={`Delete conversation ${c.title}`} onClick={onDelete}>Delete</button>
        </div>
      </>)}
    </li>
  );
}
