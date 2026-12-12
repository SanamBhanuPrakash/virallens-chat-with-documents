"use client";
import { memo, useState } from "react";
import type { Cite, Msg } from "@/lib/types";
import { plainCites } from "@/lib/report";
import { useToast } from "@/lib/toast";
import { fileIcon, Icon } from "./icons";

export type TurnActions = {
  cite: (c: Cite, m: Msg) => void; prefetchCite: (c: Cite) => void; why: (m: Msg) => void; feedback: (m: Msg, r: 1 | -1) => void;
  retry: (m: Msg) => void; ask: (q: string, viaKeyboard: boolean) => void; go: (view: "documents" | "uploads") => void;
};
export type Thumb = { url: string; versionId: string };

const PHASE: Record<string, string> = { searching: "Searching your documents", evaluating: "Weighing the evidence", drafting: "Drafting from the passages found", verifying: "Checking every claim against its source" };
const STATUS: Record<string, { label: string; cls: string; icon: "verified" | "alert" | "info" }> = {
  supported: { label: "Supported by your documents", cls: "status-ok", icon: "verified" }, partial: { label: "Partly supported", cls: "status-none", icon: "alert" },
  conflicting: { label: "Sources disagree", cls: "status-none", icon: "alert" }, insufficient: { label: "Not found in your documents", cls: "status-none", icon: "info" },
  revoked: { label: "Withheld", cls: "status-none", icon: "alert" },
};
export const pages = (c: { pageStart: number; pageEnd: number }) => `p. ${c.pageStart}${c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}`;
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const lineOf = (c: Cite) => (c.highlight?.length ? c.highlight.join(" ") : c.excerpt).replace(/\s+/g, " ");

const markdown = (m: Msg) => {
  const body = m.content.replace(/\[E(\d+)\]/g, "[$1]").replace(/^_(.+)_$/gm, "($1)");
  const src = m.citations.map((c) => `[${c.eid.slice(1)}] ${c.docName}, v${c.versionNo}, page ${c.pageStart}${c.pageEnd > c.pageStart ? `–${c.pageEnd}` : ""}: “${lineOf(c).slice(0, 200)}”`).join("\n");
  return `${body}${src ? `\n\nSources\n${src}` : ""}`;
};

/** Hovering or focusing a citation shows the line it points at, before anything is opened. */
function CitePop({ c, at }: { c: Cite; at: DOMRect }) {
  const text = lineOf(c).slice(0, 230); const width = Math.min(320, window.innerWidth - 16);
  const left = Math.max(8, Math.min(at.left + at.width / 2 - width / 2, window.innerWidth - width - 8));
  const above = at.top > 200;
  return (
    <span role="tooltip" className="cite-pop" style={{ left, width, top: above ? at.top - 8 : at.bottom + 8, transform: above ? "translateY(-100%)" : undefined }}>
      <small>{c.docName} · v{c.versionNo} · {pages(c)}</small>
      <span><mark className="hl">{text}{text.length >= 230 ? "…" : ""}</mark></span>
      <small>Select to open the page</small>
    </span>
  );
}

function Answer({ m, active, actions, className = "" }: { m: Msg; active?: string; actions: TurnActions; className?: string }) {
  const [hover, setHover] = useState<{ key: string; at: DOMRect } | null>(null);
  const lines = m.content.split("\n").filter((l) => l.trim() !== "");
  return (
    <div className={`ans ${m.draft ? "draft" : ""} ${className}`}>
      {lines.map((line, i) => {
        const note = /^_(.+)_$/.exec(line.trim());
        if (note) return <p key={i} className="note">{note[1]}</p>;
        return <p key={i}>{line.split(/(\[E\d+\])/g).map((part, k) => {
          const hit = /^\[(E\d+)\]$/.exec(part); if (!hit) return part;
          const n = hit[1]!.slice(1); const c = m.citations.find((x) => x.eid === hit[1]);
          if (m.draft || !c) return <sup key={k} className="cite is-draft">{n}</sup>;
          const key = `${i}-${k}`; const show = (el: Element) => { setHover({ key, at: el.getBoundingClientRect() }); actions.prefetchCite(c); };
          return <span key={k}>
            <button type="button" className={`cite ${m.justVerified ? "pop" : ""}`} aria-pressed={active === c.eid} aria-label={`Source ${n}: ${c.docName}, page ${c.pageStart}`}
              onMouseEnter={(e) => show(e.currentTarget)} onMouseLeave={() => setHover(null)} onFocus={(e) => show(e.currentTarget)} onBlur={() => setHover(null)} onClick={() => { setHover(null); actions.cite(c, m); }}>{n}</button>
            {hover?.key === key && <CitePop c={c} at={hover.at} />}
          </span>;
        })}{m.draft && i === lines.length - 1 && <span className="caret" aria-hidden />}</p>;
      })}
    </div>
  );
}

function Sources({ m, active, actions, thumbs }: { m: Msg; active?: string; actions: TurnActions; thumbs: Map<string, Thumb> }) {
  if (!m.citations.length) return null;
  return (
    <ul className="sources" aria-label="Sources">
      {m.citations.map((c) => {
        // the stored thumbnail is page 1 of the current version: it is only shown where that is the page cited
        const t = c.pageStart === 1 ? thumbs.get(c.documentId) : undefined; const thumb = t && t.versionId === c.versionId ? t.url : null;
        const n = c.eid.slice(1);
        return (
          <li key={c.eid}>
            <button type="button" className="source" title={c.docName} aria-pressed={active === c.eid} onClick={() => actions.cite(c, m)} onPointerEnter={() => actions.prefetchCite(c)} onFocus={() => actions.prefetchCite(c)}>
              {thumb ? <span className="n thumb"><img src={thumb} alt="" width={46} height={46} loading="lazy" decoding="async" /><b>{n}</b></span> : <span className="n">{n}</span>}
              <span className="t"><strong>{c.docName}</strong><small>{c.kind === "table" ? "table, " : ""}{pages(c)} · version {c.versionNo}{c.isCurrent === false && <em> · older version</em>}</small></span>
            </button>
          </li>);
      })}
    </ul>
  );
}

/** What the server says it did, and how long it took. Nothing is stated that it did not report. */
function meta(m: Msg): string {
  const r = m.report; const out: string[] = [];
  if (r?.documentsSearched !== undefined) out.push(`${plural(r.documentsSearched, "document")} searched`);
  if (r?.passagesConsidered !== undefined) out.push(`${plural(r.passagesConsidered, "passage")} considered`);
  if (r?.elapsedMs !== undefined) out.push(`${(r.elapsedMs / 1000).toFixed(1)} s`);
  return out.join(" · ");
}

type Props = { question?: Msg; m?: Msg; last: boolean; busy: boolean; canAsk: boolean; testModel: boolean; active?: string; whyOpen: boolean; actions: TurnActions; thumbs: Map<string, Thumb> };
export const Turn = memo(function Turn({ question, m, last, busy, canAsk, testModel, active, whyOpen, actions, thumbs }: Props) {
  const toast = useToast(); const [copied, setCopied] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(markdown(m!)); setCopied(true); setTimeout(() => setCopied(false), 1600); toast("Copied with sources", { tone: "ok" }); } catch { toast("Couldn't copy. Select the text instead.", { tone: "bad" }); } };
  let body: React.ReactNode = null;
  if (m) {
    const done = !m.draft && !m.error && !m.stopped && !m.redacted;
    const why = done && !!m.report;
    const rate = done && !!m.outcome && m.outcome !== "revoked";
    const info = done ? meta(m) : "";
    const whyButton = why && <button type="button" className="why-btn" data-why={m.id} aria-pressed={whyOpen} onClick={() => actions.why(m)}><Icon name="why" size={16} /> Why this answer</button>;
    const rating = rate && <>
      <button type="button" className={`icon-btn ${copied ? "copied" : ""}`} aria-label="Copy answer with sources" title="Copy with sources" onClick={copy}><Icon name={copied ? "check" : "copy"} size={17} /></button>
      <button type="button" className="icon-btn" aria-pressed={m.feedback === 1} aria-label="Helpful" title="Helpful" onClick={() => actions.feedback(m, 1)}><Icon name="like" size={17} /></button>
      <button type="button" className="icon-btn" aria-pressed={m.feedback === -1} aria-label="Wrong or unhelpful" title="Wrong or unhelpful" onClick={() => actions.feedback(m, -1)}><Icon name="dislike" size={17} /></button>
    </>;
    const followups = last && !busy && done && m.outcome !== "revoked" ? (m.followups ?? []).slice(0, 3) : [];
    const next = followups.length > 0 && (
      <div className="followups" role="group" aria-label="Follow-up questions"><h3>Ask next</h3>
        <ul>{followups.map((f) => <li key={f}><button type="button" disabled={!canAsk} onClick={(e) => actions.ask(f, e.detail === 0)}><Icon name="follow" size={16} /><span>{f}</span></button></li>)}</ul></div>);
    const status = <p className="status"><span className="spinner" aria-hidden />{m.draft && m.content ? (m.phase === "verifying" ? PHASE.verifying : "Drafting, not yet verified") : PHASE[m.phase ?? "searching"]}</p>;

    if (m.redacted) body = <><p className="status status-none"><Icon name="alert" size={16} /> Answer removed</p><p className="notice">{m.content || "A document this answer cited has been deleted, so the answer was removed with it."}</p></>;
    else if (m.stopped) body = <><p className="status"><Icon name="stop" size={16} /> Stopped</p><p className="notice">Nothing unverified was kept. <button type="button" className="link" onClick={() => actions.retry(m)}>Ask again</button></p></>;
    else if (m.error) body = <><p className="status status-none"><Icon name="alert" size={16} /> No answer</p><p className="notice">{m.error}</p><div className="next"><button type="button" className="btn btn-sm" onClick={() => actions.retry(m)}><Icon name="refresh" size={15} /> Try again</button></div></>;
    else if (m.draft) body = m.content
      ? <>{status}<Answer m={m} actions={actions} /></>
      : <>{status}<div className="skeleton" aria-hidden><i style={{ width: "92%" }} /><i style={{ width: "78%" }} /><i style={{ width: "54%" }} /></div></>;
    else if (m.outcome === "insufficient") body = <>
      <p className="status status-none"><Icon name="info" size={16} /> {STATUS.insufficient!.label}</p>
      <div className="refusal">
        <Answer m={m} actions={actions} />
        <p className="why">If the answer lives in another file, add it and ask again.</p>
        {m.searched?.length ? <div className="searched"><h3>Searched {plural(m.searched.length, "document")}</h3><ul>{m.searched.map((d) => <li key={d.id}><Icon name={fileIcon(d.name)} size={16} /><span>{d.name}</span><small>{d.pages ? plural(d.pages, "page") : ""}</small></li>)}</ul></div> : null}
        <Sources m={m} active={active} actions={actions} thumbs={thumbs} />
        {info && <p className="answer-meta">{info}</p>}
        <div className="next">
          <button type="button" className="btn btn-sm" onClick={() => actions.go("uploads")}><Icon name="upload" size={15} /> Add the missing document</button>
          <button type="button" className="btn btn-sm" onClick={() => actions.go("documents")}><Icon name="search" size={15} /> Search document text</button>
        </div>
        <div className="turn-actions">{rating}{whyButton}</div>
        {next}
      </div></>;
    else {
      const s = m.outcome ? STATUS[m.outcome] : undefined;
      body = <>
        {s && <p className={`status ${s.cls}`}><Icon name={s.icon} size={17} /> {testModel && m.outcome === "supported" ? "Extract from your documents (test model: may not answer the question)" : s.label}</p>}
        {m.content && <Answer m={m} active={active} actions={actions} />}
        <Sources m={m} active={active} actions={actions} thumbs={thumbs} />
        {info && <p className="answer-meta">{info}</p>}
        {(rating || whyButton) && <div className="turn-actions">{rating}{whyButton}</div>}
        {next}
      </>;
    }
  }
  return (
    <article className="turn" aria-label={question ? plainCites(question.content) : "Answer"}>
      {question && <h2 className="q">{question.content}</h2>}
      {m && <div className="a" aria-busy={m.draft || undefined}>{body}</div>}
    </article>
  );
});
