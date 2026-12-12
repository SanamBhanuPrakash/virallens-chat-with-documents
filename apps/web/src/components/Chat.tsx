"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import type { Cite, Focus, Msg } from "@/lib/types";
import { OUTCOME } from "@/lib/types";
import { EmptyChatArt } from "./art";
import { useToast } from "@/lib/toast";
import { useDraft } from "@/lib/drafts";
import { WhyThisAnswer } from "./WhyThisAnswer";

const PHASE: Record<string, string> = { searching: "Searching your documents", evaluating: "Weighing the evidence", drafting: "Drafting an answer", verifying: "Checking every claim against its source" };

/** While the server works: three lines being "read" by a marker. */
function Reading({ label }: { label: string }) {
  return (
    <div className="my-1" role="status">
      <div className="space-y-2 w-[min(28rem,90%)]">{[88, 72, 54].map((w, i) => <div key={i} className="relative h-[9px] rounded-full bg-ink/10 overflow-hidden" style={{ width: `${w}%` }}><div className="absolute inset-y-0 w-1/3 rounded-full bg-mark" style={{ animation: `read 1.5s var(--ease) ${i * 0.22}s infinite` }} /></div>)}</div>
      <style>{`@keyframes read{0%{transform:translateX(-120%)}100%{transform:translateX(320%)}}`}</style>
      <p className="mt-2 text-sm text-ink-3">{label}…</p>
    </div>
  );
}
function CitePop({ c, anchor }: { c: Cite; anchor: DOMRect }) {
  const lines = (c.highlight?.length ? c.highlight : c.excerpt.split("\n")).join(" ").slice(0, 230);
  const W = Math.min(320, window.innerWidth - 16);
  const left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - W / 2, window.innerWidth - W - 8));
  const above = anchor.top > 190; const top = above ? anchor.top - 8 : anchor.bottom + 8;
  return (
    <span role="tooltip" className="fixed z-[80] rounded-xl bg-surface p-3 text-left text-[13px] leading-snug shadow-2xl ring-1 ring-ink/10 pointer-events-none [overflow-wrap:anywhere]" style={{ left, top, width: W, transform: above ? "translateY(-100%)" : undefined, animation: "pop .2s var(--ease)" }}>
      <span className="block text-[11.5px] text-ink-3 mb-1">{c.docName} · v{c.versionNo} · page {c.pageStart}{c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}</span>
      <span className="hl">{lines}{lines.length >= 230 ? "…" : ""}</span>
      <span className="block mt-1.5 text-[11.5px] text-ink-3">Click to open the page</span>
    </span>
  );
}
function Rendered({ text, cites, draft, fresh, active, onOpen }: { text: string; cites: Cite[]; draft?: boolean; fresh?: boolean; active?: string; onOpen: (c: Cite) => void }) {
  const [hover, setHover] = useState<{ key: string; rect: DOMRect } | null>(null);
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  return <>{lines.map((line, i) => {
    const note = /^_(.+)_$/.exec(line.trim());
    if (note) return <p key={i} className="mt-2 text-sm italic text-ink-3">{note[1]}</p>;
    const parts = line.split(/(\[E\d+\])/g);
    return <p key={i} className={`${i ? "mt-2.5" : ""} ${fresh ? "verify-line" : ""}`} style={fresh ? { animationDelay: `${i * 0.22}s` } : undefined}>{parts.map((p, k) => {
      const m = /^\[(E\d+)\]$/.exec(p); if (!m) return <span key={k}>{p}</span>;
      const c = cites.find((x) => x.eid === m[1]);
      if (draft || !c) return <sup key={k} className="text-ink text-[11px] mx-0.5">{m[1]!.slice(1)}</sup>;
      const key = `${i}-${k}`; const show = (el: Element) => setHover({ key, rect: el.getBoundingClientRect() });
      return <span key={k} className="inline-block" onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={() => setHover(null)}>
        <button className={`chip ${fresh ? "chip-pop" : ""}`} style={fresh ? { animationDelay: `${0.5 + i * 0.22}s` } : undefined} aria-pressed={active === c.eid} aria-label={`Source ${m[1]!.slice(1)}: ${c.docName}, page ${c.pageStart}`} onFocus={(e) => show(e.currentTarget)} onBlur={() => setHover(null)} onClick={() => { setHover(null); onOpen(c); }}>{m[1]!.slice(1)}</button>
        {hover?.key === key && <CitePop c={c} anchor={hover.rect} />}</span>;
    })}</p>;
  })}</>;
}
const clipboardMarkdown = (m: Msg) => {
  const body = m.content.replace(/\[E(\d+)\]/g, "[$1]").replace(/^_(.+)_$/gm, "($1)");
  const src = m.citations.map((c) => `[${c.eid.slice(1)}] ${c.docName}, v${c.versionNo}, page ${c.pageStart}${c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}: “${(c.highlight?.length ? c.highlight.join(" ") : c.excerpt).replace(/\s+/g, " ").slice(0, 200)}”`).join("\n");
  return `${body}${src ? `\n\nSources\n${src}` : ""}`;
};

type Props = {
  testModel?: boolean; offline: boolean; draftKey: string; onShortcuts: () => void; library: "loading" | "reading" | "failed" | "ok";
  msgs: Msg[]; busy: boolean; scopeLabel: string; readyCount: number; focus: Focus | null; suggestions: string[]; composerRef: React.RefObject<HTMLTextAreaElement | null>;
  onAsk: (q: string) => void; onStop: () => void; onOpenCite: (c: Cite, siblings: Cite[]) => void; onFeedback: (m: Msg, r: 1 | -1) => void; onRetry: () => void; onSamples: () => void;
};
export function Chat(p: Props) {
  const [q, setQ] = useDraft(p.draftKey); const end = useRef<HTMLDivElement>(null); const toast = useToast();
  useEffect(() => { if (p.msgs.length) end.current?.scrollIntoView({ block: "end", behavior: "smooth" }); }, [p.msgs]);
  // Grow with the text, however it got there (typed, restored, recalled). Also re-measured on resize: a hidden pane measures as zero.
  const fit = () => { const el = p.composerRef.current; if (!el) return; el.style.height = "auto"; if (el.scrollHeight) el.style.height = Math.min(el.scrollHeight, 150) + "px"; };
  useLayoutEffect(fit, [q]);
  useEffect(() => { const el = p.composerRef.current?.parentElement; if (!el) return; let w = 0; const ro = new ResizeObserver(() => { if (el.clientWidth !== w) { w = el.clientWidth; fit(); } }); ro.observe(el); return () => ro.disconnect(); }, []);
  const submit = () => { const t = q.trim(); if (!t || p.busy || p.offline || !p.readyCount) return; setQ(""); p.onAsk(t); };
  const last = p.msgs[p.msgs.length - 1];
  const followups = !p.busy && last?.role === "assistant" && !last.draft && !last.error && !last.redacted && last.outcome !== "revoked" ? (last.followups ?? []).slice(0, 3) : [];
  // A suggestion disappears once asked. Keyboard users land in the question box; a tap must not open the phone keyboard.
  const askSuggestion = (text: string, viaKeyboard: boolean) => { if (viaKeyboard) p.composerRef.current?.focus(); p.onAsk(text); };
  const generic = ["What are the key dates and deadlines?", "Summarize the main obligations.", "Is anything here missing or unclear?"];
  const sug = p.suggestions.length ? p.suggestions : generic;
  const [emptyTitle, emptyHint, noDocsPlaceholder] = p.readyCount ? ["What do you need to know?", "Answers come only from your documents. Each one points to the line it used, or says it found nothing.", ""]
    : p.library === "loading" ? ["Opening your library…", "One moment.", "Opening your library…"]
    : p.library === "failed" ? ["Your documents didn’t load.", "Try again from the library. Nothing has been deleted.", "Documents unavailable"]
    : p.library === "reading" ? ["Reading your documents…", "You can ask as soon as one shows as ready.", "Waiting for a document to be ready…"]
    : ["Add a document to begin.", "Upload a file from your library. When it shows as ready, ask away.", "Upload a document first"];
  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-5 py-2.5 rule-b text-sm text-ink-2 flex items-center gap-2"><span className="dot dot-ok" /><span>Asking {p.scopeLabel}</span></div>
      <div className={`flex-1 min-h-0 scroll-y ${p.msgs.length ? "margin-rule" : ""}`} role="log" aria-live="polite" aria-label="Conversation" id="chat-scroll" style={{ overflowX: "hidden" }}>
        <div className="max-w-[46rem] mx-auto px-5 sm:px-8 py-8 pl-[4.2rem] sm:pl-[5.2rem] space-y-10 min-w-0 [overflow-wrap:anywhere]">
          {!p.msgs.length && (
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: [0.32, 0.72, 0, 1] }} className="pt-4 -ml-14 sm:-ml-[4.2rem]">
              <div className="flex items-center gap-6 max-sm:flex-col max-sm:items-start">
                <EmptyChatArt className="w-48 shrink-0" />
                <div>
                  <h2 className="text-4xl font-extrabold leading-[1.02]" style={{ fontStretch: "88%" }}>{emptyTitle}</h2>
                  <p className="mt-2 text-ink-2 max-w-[44ch]">{emptyHint}</p>
                </div>
              </div>
              {p.readyCount > 0 ? (
                <div className="mt-7"><p className="hand text-2xl text-ink-2 -rotate-1 mb-2">try one of these</p>
                  <ul className="flex flex-col gap-2 items-start">{sug.slice(0, 4).map((e, i) => <motion.li key={e} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.25 + i * 0.08, duration: 0.5, ease: [0.32, 0.72, 0, 1] }}><button className="btn text-left !h-auto !py-2 !rounded-2xl" disabled={p.offline} onClick={(ev) => askSuggestion(e, ev.detail === 0)}>{e}</button></motion.li>)}</ul></div>
              ) : p.library === "ok" && <button className="btn mt-6" onClick={p.onSamples}>Load sample documents</button>}
            </motion.div>)}
          <AnimatePresence initial={false}>{p.msgs.map((m) => m.role === "user" ? (
            <motion.div key={m.id} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.32, 0.72, 0, 1] }} className="relative">
              <span className="absolute -left-[3.1rem] sm:-left-[3.9rem] top-1.5 hand text-lg text-ink-3 -rotate-6 select-none">you</span>
              <h3 className="font-display text-[1.45rem] sm:text-[1.65rem] font-bold leading-snug break-words" style={{ fontStretch: "92%" }}>{m.content}</h3>
            </motion.div>
          ) : (
            <motion.article key={m.id} layout="position" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5, ease: [0.32, 0.72, 0, 1] }} className="relative max-w-full -mt-5" aria-label="Answer">
              {m.draft ? (
                m.content ? <div className="text-sm text-ink-3 flex items-center gap-2 mb-1.5"><span className="dot dot-busy" />Draft, not yet verified<span className="sr-only"> — {PHASE[m.phase ?? "drafting"]}</span></div> : <Reading label={PHASE[m.phase ?? "searching"]!} />
              ) : m.outcome && OUTCOME[m.outcome] ? (
                <div className="text-sm text-ink-2 flex items-center gap-2 mb-1.5"><span className={`dot ${OUTCOME[m.outcome]!.dot}`} />{p.testModel && m.outcome === "supported" ? "Extract from your documents (test model: may not answer the question)" : OUTCOME[m.outcome]!.label}</div>) : null}
              {m.error ? <p className="text-danger">{m.error} <button className="underline" onClick={p.onRetry}>Try again</button></p> : m.content ? (
                <div className={`leading-[1.7] text-[1.04rem] ${m.draft ? "draft" : ""}`}>
                  <Rendered text={m.content} cites={m.citations} draft={m.draft} fresh={m.justVerified} active={p.focus?.eid} onOpen={(c) => p.onOpenCite(c, m.citations)} />
                  {m.draft && <span className="inline-block w-[2px] h-[1.05em] bg-ink align-[-3px] ml-0.5" style={{ animation: "pulse 1s infinite" }} />}
                </div>) : null}
              {!m.draft && m.outcome === "revoked" && <p className="hand text-2xl text-danger mt-1 -rotate-1">no source, no answer.</p>}
              {!m.draft && m.citations.length > 0 && (
                <ul className="mt-4 flex flex-wrap gap-2" aria-label="Sources">
                  {m.citations.map((c) => <li key={c.eid} className="max-w-full"><button className="btn btn-sm !pl-1.5 max-w-full" title={c.docName} onClick={() => p.onOpenCite(c, m.citations)}><span className="chip !m-0 !cursor-pointer">{c.eid.slice(1)}</span><span className="truncate min-w-0 max-w-[13rem]">{c.docName}</span><span className="text-ink-3 whitespace-nowrap">v{c.versionNo} · {c.kind === "table" ? "table, " : ""}p.{c.pageStart}{c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}</span>{c.isCurrent === false && <span className="text-warn text-xs">older version</span>}</button></li>)}
                </ul>)}
              {/* also under a withheld answer: "why was this withheld" is the question it answers. Never after a source was deleted. */}
              {!m.draft && !m.error && m.report && !m.redacted && <WhyThisAnswer report={m.report} />}
              {!m.draft && !m.error && m.outcome && m.outcome !== "revoked" && !m.redacted && (
                <div className="mt-2 flex flex-wrap gap-1">
                  <button className="btn btn-ghost btn-sm" aria-pressed={m.feedback === 1} onClick={() => p.onFeedback(m, 1)}>{m.feedback === 1 ? "Marked helpful" : "Helpful"}</button>
                  <button className="btn btn-ghost btn-sm" aria-pressed={m.feedback === -1} onClick={() => p.onFeedback(m, -1)}>{m.feedback === -1 ? "Marked wrong" : "Wrong or unhelpful"}</button>
                  <button className="btn btn-ghost btn-sm" onClick={async () => { await navigator.clipboard.writeText(clipboardMarkdown(m)).catch(() => {}); toast("Copied with sources", { tone: "ok" }); }}>Copy with sources</button>
                </div>)}
              {m === last && followups.length > 0 && (
                <div className="mt-4" role="group" aria-label="Follow-up questions"><p className="hand text-xl text-ink-2 -rotate-1 mb-1.5" aria-hidden>ask next</p>
                  <ul className="flex flex-wrap gap-2">{followups.map((f) => <li key={f} className="max-w-full"><button className="btn btn-sm text-left !h-auto !py-1.5 !rounded-2xl max-w-full" disabled={p.offline || !p.readyCount} onClick={(e) => askSuggestion(f, e.detail === 0)}>{f}</button></li>)}</ul></div>)}
            </motion.article>))}</AnimatePresence>
          <div ref={end} />
        </div>
      </div>
      <form className="rule-t px-4 sm:px-8 py-3 pane" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="max-w-[46rem] mx-auto">
          <div className="rounded-[22px] p-1.5 bg-ink/[0.045] ring-1 ring-ink/10 focus-within:ring-2 focus-within:ring-verdigris transition-shadow duration-300">
            <div className="rounded-[17px] bg-[var(--c-field)] flex items-end gap-2 pl-4 pr-2 py-2 ring-1 ring-ink/5">
              <label className="flex-1"><span className="sr-only">Your question</span>
                <textarea ref={p.composerRef} rows={1} value={q} onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing) return;   // Enter that confirms an IME composition is not "send"
                    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
                    if (e.key === "ArrowUp" && !q && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { const prev = [...p.msgs].reverse().find((m) => m.role === "user"); if (prev) { e.preventDefault(); setQ(prev.content); } }
                  }} maxLength={2000}
                  placeholder={p.readyCount ? "Ask about your documents…" : noDocsPlaceholder} disabled={!p.readyCount} className="w-full resize-none bg-transparent !outline-none py-1.5 leading-snug placeholder:text-ink-3 text-ink caret-verdigris" /></label>
              {p.busy ? <button type="button" className="btn btn-sm !rounded-full" onClick={p.onStop}>Stop</button>
                : <button className="btn btn-primary btn-icon !rounded-full !w-9 !h-9 !min-h-9 group" disabled={!q.trim() || !p.readyCount || p.offline} aria-label="Ask"><span className="transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:-translate-y-px group-hover:translate-x-px" aria-hidden>↑</span></button>}
            </div>
          </div>
          <p className="mt-1.5 text-xs text-ink-3 flex flex-wrap gap-x-3"><span><kbd className="font-sans">Enter</kbd> send</span><span><kbd className="font-sans">Shift+Enter</kbd> new line</span><span><kbd className="font-sans">/</kbd> focus</span><span><kbd className="font-sans">Ctrl/⌘ K</kbd> commands</span><button type="button" className="underline hover:text-ink" onClick={p.onShortcuts}><kbd className="font-sans">?</kbd> shortcuts</button></p>
        </div>
      </form>
    </div>
  );
}
