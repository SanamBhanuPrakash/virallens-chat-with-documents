"use client";
import { useEffect, useMemo, useRef, useState } from "react";

export type Cmd = { id: string; label: string; hint?: string; group: "Actions" | "Documents" | "Conversations"; run: () => void };

/** Command palette: WAI-ARIA combobox (input) controlling a listbox. Focus stays in the input; the highlighted option is exposed with aria-activedescendant. Mounted only while open. */
export default function Palette({ onClose, cmds }: { onClose: () => void; cmds: Cmd[] }) {
  const [q, setQ] = useState(""); const [i, setI] = useState(0); const list = useRef<HTMLUListElement>(null); const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null; const own = input.current; own?.focus();
    return () => { if (document.activeElement === own || document.activeElement === document.body) opener?.focus(); };
  }, []);
  const items = useMemo(() => { const s = q.trim().toLowerCase(); return cmds.filter((c) => !s || c.label.toLowerCase().includes(s) || c.hint?.toLowerCase().includes(s)); }, [q, cmds]);
  useEffect(() => { list.current?.querySelector(`#opt-${i}`)?.scrollIntoView({ block: "nearest" }); }, [i]);
  const run = (c?: Cmd) => { if (!c) return; onClose(); setTimeout(c.run, 30); };
  let lastGroup = "";
  return (
    <div className="palette" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Command palette"
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } if (e.key === "Tab") e.preventDefault(); if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); } if (e.key === "Enter") { e.preventDefault(); run(items[i]); } }}>
        <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setI(0); }} placeholder="Search documents, conversations, actions…" aria-label="Command"
          role="combobox" aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" aria-activedescendant={items[i] ? `opt-${i}` : undefined} />
        <ul ref={list} id="palette-list" role="listbox" aria-label="Commands">
          {!items.length && <li role="presentation" className="group">Nothing matches “{q}”.</li>}
          {items.map((c, n) => { const head = c.group !== lastGroup ? c.group : ""; lastGroup = c.group; return (
            <li key={c.id} role="presentation">
              {head && <div role="presentation" className="group">{head}</div>}
              <div id={`opt-${n}`} role="option" aria-selected={n === i} tabIndex={-1} onMouseMove={() => i !== n && setI(n)} onClick={() => run(c)}><span>{c.label}</span>{c.hint && <small>{c.hint}</small>}</div>
            </li>); })}
        </ul>
        <div className="palette-foot" aria-hidden="true"><span>↑↓ move</span><span>Enter select</span><span>Esc close</span></div>
      </div>
    </div>
  );
}
