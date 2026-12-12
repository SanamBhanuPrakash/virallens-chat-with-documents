"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Doc } from "@/lib/types";
import { Icon } from "./icons";

export type ScopeProps = {
  ready: Doc[]; selected: Set<string>; onSelected: (s: Set<string>) => void;
  collections: { id: string; name: string; documents: number }[]; collection: string | null; onCollection: (id: string | null) => void; onCreateCollection: (name: string) => void;
};

/** Which files an answer may come from: everything, one collection, or ticked files. */
export function ScopePicker({ ready, selected, onSelected, collections, collection, onCollection, onCreateCollection }: ScopeProps) {
  const ref = useRef<HTMLDetailsElement>(null); const [name, setName] = useState("");
  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current; if (!d?.open) return;
      if (e instanceof KeyboardEvent) { if (e.key !== "Escape") return; e.stopPropagation(); d.open = false; d.querySelector("summary")?.focus(); }
      else if (!d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close, true);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close, true); };
  }, []);
  const on = ready.filter((d) => selected.has(d.id));
  const isOn = (id: string) => !selected.size || selected.has(id);
  const label = collection ? collections.find((c) => c.id === collection)?.name ?? "Collection" : selected.size && on.length !== ready.length ? `${on.length} of ${ready.length} documents` : `All documents (${ready.length})`;
  const add = () => { if (name.trim()) { onCreateCollection(name.trim()); setName(""); } };
  const toggle = (id: string) => {
    const next = new Set(ready.filter((d) => isOn(d.id)).map((d) => d.id));
    if (next.has(id)) next.delete(id); else next.add(id);
    if (!next.size) return;   // an answer has to come from somewhere
    onCollection(null); onSelected(next.size === ready.length ? new Set() : next);
  };
  return (
    <details className="scope" ref={ref}>
      <summary><Icon name="library" size={16} /><span className="scope-label">{label}</span><Icon name="down" size={14} /></summary>
      <div className="scope-pop" role="group" aria-label="Documents to answer from">
        {collections.length > 0 && <>
          <p>Collections</p>
          <label><input type="radio" name="vl-scope" checked={!collection} onChange={() => onCollection(null)} /><span>No collection filter</span></label>
          {collections.map((c) => <label key={c.id}><input type="radio" name="vl-scope" checked={collection === c.id} onChange={() => { onSelected(new Set()); onCollection(c.id); }} /><span>{c.name} ({c.documents})</span></label>)}
        </>}
        {!collection && <><p>Answer only from</p>
          {ready.map((d) => <label key={d.id}><input type="checkbox" checked={isOn(d.id)} onChange={() => toggle(d.id)} aria-label={`Answer from ${d.display_name}`} /><span title={d.display_name}>{d.display_name}</span></label>)}</>}
        {/* not a <form>: this sits inside the question form */}
        <div className="new-coll">
          <input className="field" aria-label="New collection name" placeholder="New collection" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} />
          <button type="button" className="btn btn-sm" disabled={!name.trim()} onClick={add}>Add</button>
        </div>
      </div>
    </details>
  );
}

type Props = {
  value: string; onChange: (v: string) => void; onSubmit: () => void; onStop: () => void; onRecall: () => string | undefined; onPickFiles: () => void;
  busy: boolean; disabled: boolean; sendBlocked: boolean; placeholder: string; inputRef: React.RefObject<HTMLTextAreaElement | null>; scope: ScopeProps;
};
export function Composer(p: Props) {
  // Grow with the text, however it got there (typed, restored, recalled). Also re-measured on resize: a hidden pane measures as zero.
  const fit = () => { const el = p.inputRef.current; if (!el) return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = Math.min(el.scrollHeight, 160) + "px"; };
  useLayoutEffect(fit, [p.value]);
  useEffect(() => { const el = p.inputRef.current?.parentElement; if (!el) return; let w = 0; const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } }); ro.observe(el); return () => ro.disconnect(); }, []);
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); p.onSubmit(); }}>
      <label className="sr-only" htmlFor="composer">Your question</label>
      <textarea id="composer" ref={p.inputRef} rows={1} value={p.value} maxLength={2000} disabled={p.disabled} placeholder={p.placeholder} onChange={(e) => p.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;   // Enter that confirms an IME composition is not "send"
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); p.onSubmit(); }
          if (e.key === "ArrowUp" && !p.value && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { const prev = p.onRecall(); if (prev) { e.preventDefault(); p.onChange(prev); } }
        }} />
      <div className="composer-bar">
        <button type="button" className="icon-btn" aria-label="Attach files" title="Attach files (U)" onClick={p.onPickFiles}><Icon name="plus" size={20} /></button>
        {p.scope.ready.length > 0 && <ScopePicker {...p.scope} />}
        <span className="spacer" />
        {p.busy ? <button key="stop" type="button" className="send" aria-label="Stop answering" onClick={p.onStop}><Icon name="stop" size={18} /></button>
          : <button key="send" type="submit" className="send" aria-label="Send question" disabled={p.sendBlocked || !p.value.trim()}><Icon name="up" size={19} /></button>}
      </div>
    </form>
  );
}
