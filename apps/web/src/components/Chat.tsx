"use client";
import { useEffect, useRef, useState } from "react";
import type { Cite, Focus, Msg } from "@/lib/types";
import { OUTCOME } from "@/lib/types";

const PHASE: Record<string, string> = { searching: "Searching your documents…", evaluating: "Weighing the evidence…", drafting: "Drafting an answer…", verifying: "Checking every claim against its source…" };

function Rendered({ text, cites, draft, active, onOpen }: { text: string; cites: Cite[]; draft?: boolean; active?: string; onOpen: (c: Cite) => void }) {
  const lines = text.split("\n").filter((l) => l.trim() !== "");
  return <>{lines.map((line, i) => {
    const note = /^_(.+)_$/.exec(line.trim());
    if (note) return <p key={i} className="mt-2 text-sm italic text-ink-3">{note[1]}</p>;
    const parts = line.split(/(\[E\d+\])/g);
    return <p key={i} className={i ? "mt-2" : ""}>{parts.map((p, k) => {
      const m = /^\[(E\d+)\]$/.exec(p); if (!m) return <span key={k}>{p}</span>;
      const c = cites.find((x) => x.eid === m[1]);
      if (draft || !c) return <sup key={k} className="text-ink-3 text-[11px] mx-0.5">{m[1]!.slice(1)}</sup>;
      return <button key={k} className="chip" aria-pressed={active === c.eid} aria-label={`Source ${m[1]!.slice(1)}: ${c.docName}, page ${c.pageStart}`} onClick={() => onOpen(c)}>{m[1]!.slice(1)}</button>;
    })}</p>;
  })}</>;
}

type Props = {
  msgs: Msg[]; busy: boolean; scopeLabel: string; readyCount: number; focus: Focus | null; hasConv: boolean;
  onAsk: (q: string) => void; onStop: () => void; onOpenCite: (c: Cite, siblings: Cite[]) => void; onFeedback: (m: Msg, r: 1 | -1) => void; onRetry: () => void;
};
export function Chat(p: Props) {
  const [q, setQ] = useState(""); const end = useRef<HTMLDivElement>(null); const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [p.msgs]);
  const submit = () => { const t = q.trim(); if (!t || p.busy) return; setQ(""); p.onAsk(t); };
  const examples = ["What are the termination terms?", "Summarize the key dates and deadlines.", "What does the table say about totals?"];
  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-4 py-2.5 rule-b text-sm text-ink-2 flex items-center gap-2"><span className="dot dot-ok" /><span>Asking {p.scopeLabel}</span></div>
      <div className="flex-1 min-h-0 scroll-y px-4 sm:px-8 py-6" role="log" aria-live="polite" aria-label="Conversation">
        <div className="max-w-[46rem] mx-auto space-y-7">
          {!p.msgs.length && (
            <div className="pt-10">
              <h2 className="text-3xl font-semibold leading-tight">{p.readyCount ? "What do you need to know?" : "Add a document to begin"}</h2>
              <p className="mt-2 text-ink-2 max-w-[50ch]">{p.readyCount ? "Answers come only from your documents, and each one links to the passage it used. If the documents don't say, you'll be told." : "Upload a PDF, text or Markdown file on the left. When it shows as ready, ask away."}</p>
              {p.readyCount > 0 && <ul className="mt-5 flex flex-wrap gap-2">{examples.map((e) => <li key={e}><button className="btn btn-sm" onClick={() => p.onAsk(e)}>{e}</button></li>)}</ul>}
            </div>)}
          {p.msgs.map((m) => m.role === "user" ? (
            <div key={m.id} className="flex justify-end"><p className="max-w-[85%] rounded-2xl rounded-br-sm bg-verdigris-soft px-4 py-2.5 whitespace-pre-wrap break-words">{m.content}</p></div>
          ) : (
            <article key={m.id} className="max-w-full" aria-label="Answer">
              {m.draft ? (
                <div className="text-sm text-ink-3 flex items-center gap-2 mb-1.5"><span className="dot dot-busy" />{m.content ? "Draft, not yet verified" : PHASE[m.phase ?? "searching"]}{m.content && <span className="sr-only"> — {PHASE[m.phase ?? "drafting"]}</span>}</div>
              ) : m.outcome && OUTCOME[m.outcome] ? (
                <div className="text-sm text-ink-2 flex items-center gap-2 mb-1.5"><span className={`dot ${OUTCOME[m.outcome]!.dot}`} />{OUTCOME[m.outcome]!.label}</div>) : null}
              {m.error ? <p className="text-danger">{m.error} <button className="underline" onClick={p.onRetry}>Try again</button></p> : (
                <div className={`leading-relaxed ${m.draft ? "draft" : ""}`}><Rendered text={m.content} cites={m.citations} draft={m.draft} active={p.focus?.eid} onOpen={(c) => p.onOpenCite(c, m.citations)} /></div>)}
              {!m.draft && m.citations.length > 0 && (
                <ul className="mt-3 flex flex-wrap gap-2" aria-label="Sources">
                  {m.citations.map((c) => <li key={c.eid}><button className="btn btn-sm" onClick={() => p.onOpenCite(c, m.citations)}><span className="chip !m-0 !cursor-pointer">{c.eid.slice(1)}</span><span className="truncate max-w-[14rem]">{c.docName}</span><span className="text-ink-3">v{c.versionNo} · {c.kind === "table" ? "table, " : ""}p.{c.pageStart}{c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}</span>{c.isCurrent === false && <span className="text-warn text-xs">older version</span>}</button></li>)}
                </ul>)}
              {!m.draft && !m.error && m.outcome && m.outcome !== "revoked" && !m.redacted && (
                <div className="mt-2 flex gap-1">
                  <button className="btn btn-ghost btn-sm" aria-pressed={m.feedback === 1} onClick={() => p.onFeedback(m, 1)}>{m.feedback === 1 ? "Marked helpful" : "Helpful"}</button>
                  <button className="btn btn-ghost btn-sm" aria-pressed={m.feedback === -1} onClick={() => p.onFeedback(m, -1)}>{m.feedback === -1 ? "Marked wrong" : "Wrong or unhelpful"}</button>
                </div>)}
            </article>))}
          <div ref={end} />
        </div>
      </div>
      <form className="rule-t px-4 sm:px-8 py-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="max-w-[46rem] mx-auto flex gap-2 items-end">
          <label className="flex-1"><span className="sr-only">Your question</span>
            <textarea ref={ta} rows={1} value={q} onChange={(e) => { setQ(e.target.value); e.target.style.height = "auto"; e.target.style.height = Math.min(e.target.scrollHeight, 160) + "px"; }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }} maxLength={2000}
              placeholder={p.readyCount ? "Ask about your documents" : "Upload a document first"} disabled={!p.readyCount} className="field resize-none leading-snug" /></label>
          {p.busy ? <button type="button" className="btn" onClick={p.onStop}>Stop</button> : <button className="btn btn-primary" disabled={!q.trim() || !p.readyCount}>Ask</button>}
        </div>
        <p className="max-w-[46rem] mx-auto mt-1.5 text-xs text-ink-3">Press Enter to send, Shift+Enter for a new line. Check the highlighted source before you rely on an answer.</p>
      </form>
    </div>
  );
}
