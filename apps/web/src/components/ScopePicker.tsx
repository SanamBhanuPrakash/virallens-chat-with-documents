"use client";
// The composer's "which files?" chip and its picker: a popover above the chip, a bottom sheet on phones. A modal <dialog> gives the focus trap and Esc.
import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ALL, fromTicked, inScope, MAX_FILES, scopeLabel, type Pick } from "@/lib/scope";
import type { Doc } from "@/lib/types";
import { fileIcon, Icon } from "./icons";

export type ScopeProps = { ready: Doc[]; reading: number; folders: { id: string; name: string }[]; pick: Pick; onPick: (p: Pick) => void };

function Box({ on, some, disabled, onChange, label }: { on: boolean; some?: boolean; disabled?: boolean; onChange: () => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!some && !on; });
  return <input ref={ref} type="checkbox" checked={on} disabled={disabled} onChange={onChange} aria-label={label} />;
}

function Picker({ ready, reading, folders, pick, onPick, at, onClose }: ScopeProps & { at: React.CSSProperties; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null); const search = useRef<HTMLInputElement>(null); const done = useRef<HTMLButtonElement>(null); const title = useId();
  const [q, setQ] = useState("");
  const chosen = inScope(pick, ready); const ticked = new Set(chosen.map((d) => d.id));
  const [open, setOpen] = useState<Set<string>>(() => new Set(folders.filter((f) => { const own = ready.filter((d) => d.collection_id === f.id); const n = own.filter((d) => ticked.has(d.id)).length; return pick.kind === "files" && n > 0 && n < own.length; }).map((f) => f.id)));
  useEffect(() => {
    const d = ref.current!; if (!d.open) d.showModal();
    // a phone would raise its keyboard over the list, so only a mouse or trackpad starts in the search box
    (window.matchMedia("(pointer: fine)").matches && window.innerWidth > 560 ? search.current : done.current)?.focus();
    window.addEventListener("resize", onClose); return () => window.removeEventListener("resize", onClose);
  }, []);

  const term = q.trim().toLowerCase();
  const hit = (name: string) => name.toLowerCase().includes(term);
  const known = new Set(folders.map((f) => f.id));
  const groups = folders.map((f) => {
    const own = ready.filter((d) => d.collection_id === f.id);
    return { ...f, own, shown: !term || hit(f.name) ? own : own.filter((d) => hit(d.display_name)) };
  }).filter((g) => !term || hit(g.name) || g.shown.length);
  const loose = ready.filter((d) => !d.collection_id || !known.has(d.collection_id)).filter((d) => !term || hit(d.display_name));
  const matches = [...groups.flatMap((g) => g.shown), ...loose];

  const set = (ids: string[], on: boolean, folder?: string) => {
    const next = new Set(ticked); ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    onPick(fromTicked(next, ready, on ? folder : undefined));
  };
  const all = () => (term ? set(matches.map((d) => d.id), true) : onPick(ALL));
  const none = () => (term ? set(matches.map((d) => d.id), false) : onPick({ kind: "files", ids: [] }));
  const expand = (id: string, on: boolean) => setOpen((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });
  // Arrow keys walk the boxes; Right and Left open and close the folder under the cursor. Tab keeps working as usual.
  const keys = (e: React.KeyboardEvent<HTMLUListElement>) => {
    const el = e.target as HTMLElement; const boxes = [...e.currentTarget.querySelectorAll<HTMLInputElement>("input:not(:disabled)")];
    const folder = el.closest<HTMLElement>("[data-folder]")?.dataset.folder;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const i = boxes.indexOf(el as HTMLInputElement); const next = i < 0 ? boxes[0] : boxes[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); } else if (e.key === "ArrowUp") { e.preventDefault(); search.current?.focus(); }
    } else if (folder && (e.key === "ArrowRight" || e.key === "ArrowLeft")) { e.preventDefault(); expand(folder, e.key === "ArrowRight"); }
  };
  const file = (d: Doc) => (
    <li key={d.id}><label className="pick-row"><Box on={ticked.has(d.id)} onChange={() => set([d.id], !ticked.has(d.id))} />
      <Icon name={fileIcon(d.display_name)} size={17} /><span className="pick-name" title={d.display_name}>{d.display_name}</span></label></li>);
  const count = pick.kind === "all" ? `All ${ready.length} documents` : `${chosen.length} of ${ready.length} selected`;

  return createPortal(
    <dialog ref={ref} className="picker" style={at} aria-labelledby={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }} onKeyDown={(e) => { if (e.key === "Escape") e.stopPropagation(); }}>
      <div className="pick-box">
        <div className="pick-head"><h2 id={title}>Answer from</h2><p role="status">{count}</p></div>
        <div className="search"><Icon name="search" size={17} /><input ref={search} className="field" type="search" aria-label="Search files and folders" placeholder="Search files and folders" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); if (e.key === "ArrowDown") { e.preventDefault(); ref.current?.querySelector<HTMLInputElement>(".pick-list input:not(:disabled)")?.focus(); } }} /></div>
        <div className="pick-tools">
          <button type="button" className="btn btn-sm" onClick={all} disabled={term ? !matches.length : pick.kind === "all"}>{term ? "Select matches" : "Select all"}</button>
          <button type="button" className="btn btn-sm" onClick={none} disabled={term ? !matches.length : !chosen.length}>{term ? "Unselect matches" : "Unselect all"}</button>
        </div>
        <ul className="pick-list" aria-label="Files and folders" onKeyDown={keys}>
          {groups.map((g) => {
            const n = g.own.filter((d) => ticked.has(d.id)).length; const isOpen = open.has(g.id) || (!!term && g.shown.length > 0);
            return <li key={g.id} data-folder={g.id}>
              <div className="pick-folder">
                <button type="button" className="icon-btn pick-twist" aria-expanded={isOpen} aria-label={`Files in ${g.name}`} disabled={!g.own.length} onClick={() => expand(g.id, !isOpen)}><Icon name={isOpen ? "down" : "right"} size={16} /></button>
                <label className="pick-row"><Box on={!!g.own.length && n === g.own.length} some={n > 0} disabled={!g.own.length} onChange={() => set(g.own.map((d) => d.id), n < g.own.length, g.id)} />
                  <Icon name="folder" size={17} /><span className="pick-name" title={g.name}>{g.name}</span><small>{!g.own.length ? "no ready files" : n && n < g.own.length ? `${n} of ${g.own.length}` : g.own.length}</small></label>
              </div>
              {isOpen && <ul className="pick-sub" aria-label={`Files in ${g.name}`}>{g.shown.map(file)}</ul>}
            </li>;
          })}
          {folders.length > 0 && loose.length > 0 && <li className="pick-label">Unfiled</li>}
          {loose.map(file)}
          {!matches.length && !groups.length && <li className="pick-none">Nothing matches “{q.trim()}”.</li>}
        </ul>
        {reading > 0 && <p className="pick-note">{reading === 1 ? "1 file is" : `${reading} files are`} still being read and can’t be asked about yet.</p>}
        {!chosen.length && <p className="pick-note is-warn" role="alert">Nothing selected. Choose at least one file, or <button type="button" className="link" onClick={() => onPick(ALL)}>ask all documents</button>.</p>}
        {pick.kind === "files" && chosen.length > MAX_FILES && <p className="pick-note is-warn" role="alert">Choose up to {MAX_FILES} files, a whole folder, or all documents.</p>}
        <div className="pick-foot"><button ref={done} type="button" className="btn btn-primary btn-block" onClick={onClose}>Done</button></div>
      </div>
    </dialog>, document.body);
}

export function ScopePicker(p: ScopeProps) {
  const chip = useRef<HTMLButtonElement>(null); const [at, setAt] = useState<React.CSSProperties | null>(null);
  const narrowed = p.pick.kind !== "all";
  const show = () => {
    const r = chip.current!.getBoundingClientRect();
    setAt({ "--pick-x": `${Math.max(12, Math.min(r.left, window.innerWidth - 412))}px`, "--pick-y": `${window.innerHeight - r.top + 8}px`, "--pick-h": `${Math.max(280, r.top - 24)}px` } as React.CSSProperties);
  };
  const close = () => { setAt(null); requestAnimationFrame(() => chip.current?.focus({ preventScroll: true })); };
  const label = scopeLabel(p.pick, p.ready, p.folders);
  return (
    <div className={`scope${narrowed ? " is-narrow" : ""}`}>
      <button ref={chip} type="button" className="scope-chip" aria-haspopup="dialog" aria-expanded={!!at} aria-label={`Answer from: ${label}. Choose files`} onClick={show}>
        <Icon name={p.pick.kind === "folder" ? "folder" : "library"} size={16} /><span className="scope-label">{label}</span>{!narrowed && <Icon name="down" size={14} />}
      </button>
      {narrowed && <button type="button" className="scope-clear" aria-label="Clear selection, ask all documents" title="Ask all documents" onClick={() => { p.onPick(ALL); chip.current?.focus(); }}><Icon name="x" size={15} /></button>}
      {at && <Picker {...p} at={at} onClose={close} />}
    </div>
  );
}
