"use client";
import type { Cite, Msg } from "@/lib/types";
import { plainCites, removedByReason, working } from "@/lib/report";
import { Icon } from "./icons";
import { pages } from "./Turn";

const CALC: Record<string, string> = { sum: "Sum", diff: "Difference", avg: "Average", max: "Largest", min: "Smallest", pct: "Percentage change" };
/** What the server did to check one answer. Every line is optional in the data; nothing is stated that the server did not report. */
export default function WhyPanel({ question, m, onClose, onCite }: { question?: string; m: Msg; onClose: () => void; onCite: (c: Cite) => void }) {
  const r = m.report ?? {}; const kept = r.kept ?? [], removed = r.removed ?? [], calcs = r.calculations ?? [];
  const tally = ([["Passages considered", r.passagesConsidered], ["Claims kept", r.kept?.length], ["Claims removed", r.removed?.length]] as const).filter(([, v]) => v !== undefined);
  return (
    <>
      <div className="panel-head"><Icon name="why" size={20} /><div><h2 id="why-title">Why this answer</h2><p>Checked before you saw it</p></div><button type="button" className="icon-btn" id="panel-close" aria-label="Close panel" onClick={onClose}><Icon name="x" /></button></div>
      <div className="why-body" tabIndex={0} role="region" aria-label="How this answer was checked">
        {question && <p className="why-q">“{question}”</p>}
        {tally.length > 0 && <dl className="tally">{tally.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        <p className="why-note">{r.documentsSearched !== undefined && `${r.documentsSearched} document${r.documentsSearched === 1 ? "" : "s"} searched. `}{r.checkedBy === "rules+model" ? "Checked by fixed rules and a second model." : r.checkedBy === "rules" ? "Only the fixed rules ran (sources and numbers). No second model read it against its passages." : ""}</p>
        {r.kept && <><h3>Claims kept</h3>{kept.length ? <ul className="why-list">{kept.map((k, i) => {
          const cites = [...k.matchAll(/\[(E\d+)\]/g)].map((x) => m.citations.find((c) => c.eid === x[1])).filter((c): c is Cite => !!c);
          return <li key={i}><Icon name="check" size={16} /><div>{plainCites(k)}{cites.length > 0 && <span className="reason">Matches {cites.map((c, n) => <span key={n}>{n > 0 && " and "}<button type="button" className="link" onClick={() => onCite(c)}>{c.docName}, {pages(c)}</button></span>)}</span>}</div></li>;
        })}</ul> : <p className="why-note">No claim could be supported, so no answer was written.</p>}</>}
        {r.removed && <><h3>Claims removed</h3>{removed.length ? <ul className="why-list">{removedByReason(removed).map((x) => <li key={x.reason} className="is-cut"><Icon name="x" size={16} /><div>{x.count > 1 ? `${x.count} statements removed` : "One statement removed"}<span className="reason">{x.reason} Text that could not be verified is never shown.</span></div></li>)}</ul> : <p className="why-note">Nothing was drafted that had to be removed.</p>}</>}
        {r.calculations && <><h3>Calculations</h3>{calcs.length ? <><dl className="calc">{calcs.map((c, i) => <div key={i}><dt>{CALC[c.op] ?? c.op}</dt><dd style={{ gridColumn: "1 / -1" }}>{working(c)}</dd></div>)}</dl><p className="why-note">Done by code on the server, not written by the model.</p></> : <p className="why-note">No arithmetic. Figures are quoted as they appear in the file.</p>}</>}
        {m.citations.length > 0 && <><h3>Passages cited</h3><ul className="why-list">{m.citations.map((c) => <li key={c.eid}><div>
          <p className="where"><button type="button" className="link" onClick={() => onCite(c)}>{c.docName}, {pages(c)}</button><span className="badge">v{c.versionNo}</span></p>
          <p className="passage">{(c.highlight?.length ? c.highlight.join(" ") : c.excerpt).replace(/\s+/g, " ").slice(0, 260)}</p></div></li>)}</ul></>}
      </div>
    </>
  );
}
