"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Doc, Msg } from "@/lib/types";
import { useDraft } from "@/lib/drafts";
import { scopeProblem } from "@/lib/scope";
import { Composer, type ScopeProps } from "./Composer";
import { Turn, type Thumb, type TurnActions } from "./Turn";
import { Icon } from "./icons";

export type Suggestion = { q: string; doc: string };
type Props = {
  msgs: Msg[]; loadingChat: boolean; busy: boolean; offline: boolean; testModel: boolean; draftKey: string; composerRef: React.RefObject<HTMLTextAreaElement | null>;
  docs: Doc[]; library: "loading" | "reading" | "failed" | "ok"; scope: ScopeProps; suggestions: Suggestion[];
  openCite: { msgId?: string; eid?: string } | null; whyFor: string | null; actions: TurnActions; uploading: string | null;
  onStop: () => void; onSamples: () => void; onPickFiles: () => void; onReload: () => void;
};

const GENERIC = ["What are the key dates and deadlines?", "Summarise the main obligations.", "What amounts or limits are stated?", "Is anything here missing or unclear?"];
/** Questions about the synthetic sample files, offered before anything is uploaded. */
const SAMPLE_QS: Suggestion[] = [
  { q: "How much notice is needed to terminate the services agreement?", doc: "Master Services Agreement" },
  { q: "What was total revenue in 2024?", doc: "Annual Report 2024" },
  { q: "What is the nightly hotel cap for tier-1 cities?", doc: "Travel Policy" },
  { q: "When can economy class be booked for flights?", doc: "Travel Policy" },
];

const STAGE = { reading: "Reading page", ocr: "Reading scanned page", indexing: "Indexing passage" };
/** The server's own count for the first file still being read. */
function progressLine(docs: Doc[]): string | null {
  const d = docs.find((x) => x.status === "processing" && x.progress?.total); if (!d?.progress) return null;
  return `${d.display_name}: ${STAGE[d.progress.stage].toLowerCase()} ${d.progress.done} of ${d.progress.total}. You can ask as soon as one shows as ready.`;
}

export function Chat(p: Props) {
  const [q, setQ] = useDraft(p.draftKey); const ready = p.scope.ready;
  const scroller = useRef<HTMLDivElement>(null); const column = useRef<HTMLDivElement>(null); const stick = useRef(true); const [away, setAway] = useState(false); const [said, setSaid] = useState("");
  const toEnd = () => { const el = scroller.current; if (el) el.scrollTop = el.scrollHeight; };
  // Follow new text only while the reader is already at the bottom; reading further up is never interrupted.
  const onScroll = () => { const el = scroller.current!; const near = el.scrollHeight - el.scrollTop - el.clientHeight < 90; stick.current = near; setAway(!near && p.msgs.length > 0); };
  const questions = p.msgs.filter((m) => m.role === "user"); const lastQuestion = questions[questions.length - 1]?.id;
  useLayoutEffect(() => { stick.current = true; setAway(false); if (p.msgs.length) toEnd(); else if (scroller.current) scroller.current.scrollTop = 0; }, [lastQuestion]);
  useLayoutEffect(() => { if (stick.current && p.msgs.length) toEnd(); }, [p.msgs]);
  useEffect(() => {
    const el = scroller.current, col = column.current; if (!el || !col) return;
    const ro = new ResizeObserver(() => { if (stick.current && col.querySelector(".turn")) toEnd(); }); ro.observe(el); ro.observe(col); return () => ro.disconnect();
  }, []);

  const turns = useMemo(() => {
    const out: { key: string; question?: Msg; answer?: Msg }[] = [];
    for (const m of p.msgs) {
      const prev = out[out.length - 1];
      if (m.role === "user") out.push({ key: m.id, question: m }); else if (prev && !prev.answer) prev.answer = m; else out.push({ key: m.id, answer: m });
    }
    return out;
  }, [p.msgs]);
  const thumbs = useMemo(() => new Map<string, Thumb>(p.docs.filter((d) => d.thumb_url).map((d) => [d.id, { url: d.thumb_url!, versionId: d.current_version_id }])), [p.docs]);

  // Announce the start and the end of an answer, not every streamed word.
  const last = p.msgs[p.msgs.length - 1]; const wasDraft = useRef(false);
  useEffect(() => {
    if (last?.draft && !wasDraft.current) setSaid("Searching your documents");
    if (!last?.draft && wasDraft.current && last?.role === "assistant") setSaid(last.stopped ? "Stopped" : last.error ? last.error : `${last.outcome === "insufficient" ? "Not found. " : last.outcome === "revoked" ? "Withheld. " : "Answer checked. "}${last.content.replace(/\[E(\d+)\]/g, "[$1]")}`);
    wasDraft.current = !!last?.draft;
  }, [last?.draft, last?.id]);

  const canAsk = !p.busy && !p.offline && ready.length > 0 && !scopeProblem(p.scope.pick, ready);
  const submit = () => { const t = q.trim(); if (!t || !canAsk) return; setQ(""); stick.current = true; p.actions.ask(t, false); };
  const empty = !p.docs.length;
  const placeholder = ready.length ? (p.offline ? "Reconnect to ask" : "Ask about your documents") : p.library === "loading" ? "Opening your library…" : p.library === "reading" ? "Waiting for a document to be ready…" : p.library === "failed" ? "Documents unavailable" : "Add a document to start asking";
  const list = (items: Suggestion[], run: (s: Suggestion, viaKeyboard: boolean) => void, disabled = false) => (
    <div className="suggest">{items.map((s) => <button key={s.q} type="button" disabled={disabled} onClick={(e) => run(s, e.detail === 0)}>{s.q}<small>{s.doc}</small></button>)}</div>);

  let start: React.ReactNode = null;
  if (!turns.length) {
    if (p.loadingChat || p.library === "loading") start = <div className="starter-skel" aria-label="Loading"><span className="sk" style={{ height: 34, width: "62%" }} /><span className="sk" style={{ height: 14, width: "88%" }} /><span className="sk" style={{ height: 120, borderRadius: 26 }} /></div>;
    else if (p.library === "failed" && empty) start = <div className="starter"><h2>Your documents didn’t load.</h2><p role="alert">Nothing has been deleted.</p><div className="next"><button type="button" className="btn btn-primary" onClick={p.onReload}>Try again</button></div></div>;
    else if (empty) start = <>
      <h1 id="page-title">Ask your documents.</h1>
      <p className="lede">Add contracts, policies or spreadsheets. Every answer cites the exact page, and if nothing supports an answer you are told so.</p>
      <div className="drop"><span className="drop-ic"><Icon name="upload" size={22} /></span><strong>Drop files anywhere, or paste them</strong><p>PDF, Office files, images, and text or code files. Files go straight to private storage.</p>
        <div className="inline-row" style={{ justifyContent: "center", marginTop: 12 }}><button type="button" className="btn btn-primary" style={{ marginTop: 0 }} onClick={p.onPickFiles}>Choose files</button><button type="button" className="btn" style={{ marginTop: 0 }} onClick={p.onSamples}>Load sample documents</button></div></div>
      <h2>No files to hand? Ask one of these on sample documents</h2>
      {list(SAMPLE_QS, (s) => { setQ(s.q); p.onSamples(); })}
    </>;
    else if (!ready.length) start = <div className="starter"><h2>{p.library === "reading" ? "Reading your documents…" : "No document is ready yet."}</h2><p>{p.library === "reading" ? progressLine(p.docs) ?? "You can ask as soon as one shows as ready." : "Open Documents to see what went wrong, or add another file."}</p>
      {p.library === "reading" ? <div className="skeleton" aria-hidden><i style={{ width: "70%" }} /><i style={{ width: "48%" }} /></div> : <div className="next"><button type="button" className="btn" onClick={() => p.actions.go("documents")}>Open Documents</button></div>}</div>;
    else {
      const items = p.suggestions.length ? p.suggestions : GENERIC.map((g) => ({ q: g, doc: "Any document" }));
      // A suggestion disappears once asked. Keyboard users land in the question box; a tap must not open the phone keyboard.
      start = <div className="starter"><h2>What would you like to check?</h2><p>Ask in plain words. If your files don’t say it, you’ll be told that.</p>{list(items.slice(0, 4), (s, kb) => p.actions.ask(s.q, kb), !canAsk)}</div>;
    }
  }
  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">{said}</p>
      <div className="chat-area">
        <div className="scroll" id="chat-scroll" ref={scroller} onScroll={onScroll} tabIndex={0} role="region" aria-label="Conversation">
          <div className={`col ${!turns.length && empty ? "home" : ""}`} ref={column}>
            {start}
            {turns.map((t, i) => <Turn key={t.key} question={t.question} m={t.answer} last={i === turns.length - 1} busy={p.busy} canAsk={canAsk} testModel={p.testModel}
              active={t.answer && p.openCite?.msgId === t.answer.id ? p.openCite.eid : undefined} whyOpen={!!t.answer && p.whyFor === t.answer.id} actions={p.actions} thumbs={thumbs} />)}
          </div>
        </div>
        {away && <button type="button" className="btn btn-sm jump" onClick={() => { stick.current = true; setAway(false); /* a moving target while words arrive: jump */ scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: p.busy || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }}><Icon name="down" size={15} /> Jump to latest</button>}
      </div>
      <div className="composer-wrap">
        {p.uploading && <div className="tray" role="status"><Icon name="upload" size={16} /><span>{p.uploading}</span><button type="button" className="btn btn-sm" onClick={() => p.actions.go("uploads")}>View</button></div>}
        <Composer value={q} onChange={setQ} onSubmit={submit} onStop={p.onStop} onRecall={() => questions[questions.length - 1]?.content} onPickFiles={p.onPickFiles}
          busy={p.busy} disabled={!ready.length} sendBlocked={!canAsk} placeholder={placeholder} inputRef={p.composerRef} scope={p.scope} />
        <p className="hint">Answers come only from your files, each with the page it came from.</p>
      </div>
    </>
  );
}
