"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

export type Cmd = { id: string; label: string; hint?: string; group: "Actions" | "Documents" | "Conversations"; run: () => void };

/** Command palette: WAI-ARIA combobox (input) controlling a listbox. Focus stays in the input; the highlighted option is exposed with aria-activedescendant. */
export function Palette({ open, onClose, cmds }: { open: boolean; onClose: () => void; cmds: Cmd[] }) {
  const [q, setQ] = useState(""); const [i, setI] = useState(0); const list = useRef<HTMLUListElement>(null); const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return; const opener = document.activeElement as HTMLElement | null; const own = input.current; own?.focus();
    return () => { if (document.activeElement === own || document.activeElement === document.body) opener?.focus(); };
  }, [open]);
  useEffect(() => { if (!open) { setQ(""); setI(0); } }, [open]);      // reset on close so reopening is always clean (no stale text)
  const items = useMemo(() => { const s = q.trim().toLowerCase(); return cmds.filter((c) => !s || c.label.toLowerCase().includes(s) || c.hint?.toLowerCase().includes(s)); }, [q, cmds]);
  useEffect(() => setI(0), [q]);
  useEffect(() => { list.current?.querySelector(`#opt-${i}`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const run = (c?: Cmd) => { if (!c) return; onClose(); setTimeout(c.run, 60); };
  let lastGroup = "";
  return (
    <AnimatePresence>{open && (
      <motion.div className="fixed inset-0 z-[70] flex items-start justify-center pt-[14vh] px-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}
        onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} style={{ background: "rgba(8,14,10,.5)" }}>
        <motion.div role="dialog" aria-modal="true" aria-label="Command palette" initial={{ y: -16, scale: 0.97, opacity: 0 }} animate={{ y: 0, scale: 1, opacity: 1 }} exit={{ y: -8, scale: 0.98, opacity: 0 }} transition={{ type: "spring", stiffness: 520, damping: 38 }}
          className="w-full max-w-xl rounded-2xl bg-surface ring-1 ring-rule shadow-2xl overflow-hidden"
          onKeyDown={(e) => { if (e.key === "Escape") onClose(); if (e.key === "Tab") e.preventDefault(); if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); } if (e.key === "Enter") { e.preventDefault(); run(items[i]); } }}>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents, conversations, actions…" aria-label="Command"
            role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" aria-activedescendant={items[i] ? `opt-${i}` : undefined}
            className="w-full bg-transparent px-5 py-4 text-[16px] !outline-none rule-b placeholder:text-ink-3" />
          <ul ref={list} id="palette-list" role="listbox" aria-label="Commands" className="max-h-[50vh] overflow-y-auto py-2">
            {!items.length && <li role="presentation" className="px-5 py-6 text-sm text-ink-3">Nothing matches “{q}”.</li>}
            {items.map((c, n) => { const head = c.group !== lastGroup ? c.group : ""; lastGroup = c.group; return (
              <li key={c.id} role="presentation">
                {head && <div role="presentation" className="px-5 pt-2 pb-1 text-xs font-semibold text-ink-3">{head}</div>}
                <div id={`opt-${n}`} role="option" aria-selected={n === i} tabIndex={-1} className={`px-5 py-2.5 flex items-center justify-between gap-3 cursor-pointer ${n === i ? "bg-verdigris-soft" : ""}`}
                  onMouseMove={() => i !== n && setI(n)} onClick={() => run(c)}><span className="truncate">{c.label}</span>{c.hint && <span className="text-xs text-ink-3 shrink-0">{c.hint}</span>}</div>
              </li>); })}
          </ul>
          <div className="rule-t px-5 py-2 text-xs text-ink-3 flex gap-4" aria-hidden="true"><span>↑↓ move</span><span>Enter select</span><span>Esc close</span></div>
        </motion.div>
      </motion.div>)}</AnimatePresence>
  );
}
