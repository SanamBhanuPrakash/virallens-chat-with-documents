"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ALL, scopeProblem } from "@/lib/scope";
import { Icon } from "./icons";
import { ScopePicker, type ScopeProps } from "./ScopePicker";

export type { ScopeProps };

type Props = {
  value: string; onChange: (v: string) => void; onSubmit: () => void; onStop: () => void; onRecall: () => string | undefined; onPickFiles: () => void;
  busy: boolean; disabled: boolean; sendBlocked: boolean; placeholder: string; inputRef: React.RefObject<HTMLTextAreaElement | null>; scope: ScopeProps;
};
export function Composer(p: Props) {
  const problem = scopeProblem(p.scope.pick, p.scope.ready);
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
      {problem && <p className="scope-problem" role="status">{problem} <button type="button" className="link" onClick={() => p.scope.onPick(ALL)}>Ask all documents</button></p>}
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
