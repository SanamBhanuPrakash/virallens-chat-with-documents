"use client";
// "Summarise": the main points of one document, each tied to the page it came from. Used by the inspector, the document dialog and folders.
import { checkSummary, useSummary, writeSummary, type Point } from "@/lib/summaries";
import { timeAgo } from "@/lib/api";
import type { Doc } from "@/lib/types";
import { Icon } from "./icons";

const pages = (p: Point) => (p.pageEnd > p.pageStart ? `Pages ${p.pageStart}–${p.pageEnd}` : `Page ${p.pageStart}`);

export function DocSummary({ doc, onOpen, title = "Summary" }: { doc: Doc; onOpen: (p: Point, versionId: string) => void; title?: string }) {
  const { phase, summary, error } = useSummary(doc);
  const writing = phase === "writing";
  const cov = summary?.coverage; const partial = !!cov && cov.partsRead < cov.partsTotal;
  return (
    <section className="sum" aria-label={`${title}: ${doc.display_name}`} aria-busy={writing}>
      <h3>{title}</h3>
      {phase === "unknown" || phase === "checking" ? <div className="skeleton" aria-label="Looking for a summary"><i style={{ width: "80%" }} /><i style={{ width: "55%" }} /></div> : <>
        {!summary && !writing && <>
          <p className="sum-note">AI reads the document and lists its main points, each with the page to check.</p>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => writeSummary(doc)}><Icon name="sparkle" size={16} /> Summarise</button>
        </>}
        {writing && <p className="sum-busy" role="status"><span className="spinner" aria-hidden="true" /> {summary ? "Writing a new summary…" : "Reading the document and writing a summary. This can take a minute."}</p>}
        {writing && !summary && <div className="skeleton" aria-hidden="true"><i /><i style={{ width: "90%" }} /><i style={{ width: "60%" }} /></div>}
        {summary && <>
          {summary.points.length ? <ol className="sum-points">{summary.points.map((p, i) => (
            <li key={i}><p>{p.text}</p><button type="button" className="sum-page" onClick={() => onOpen(p, summary.versionId)} aria-label={`${pages(p)}: show the passage behind point ${i + 1}`}><Icon name="file" size={14} /> {pages(p)}</button></li>))}</ol>
            : <p className="sum-note">No point could be tied to a page, so none is shown.</p>}
          {cov && <p className={`sum-note${partial ? " is-warn" : ""}`}>{partial ? `Only ${cov.partsRead} of ${cov.partsTotal} parts of this document were read, so points may be missing.` : `The whole document was read (${cov.partsTotal} of ${cov.partsTotal} parts).`}</p>}
          <p className="sum-note">Written by AI {timeAgo(summary.createdAt)}. Check the page before relying on a point.</p>
          <button type="button" className="btn btn-sm" aria-disabled={writing} onClick={() => writeSummary(doc)}><Icon name="refresh" size={15} /> Regenerate</button>
        </>}
        {error && !writing && <div className="sum-error"><p className="fmsg is-error" role="alert">{error}</p>
          {!summary && <button type="button" className="link" onClick={() => checkSummary(doc)}>Check again</button>}</div>}
      </>}
    </section>
  );
}
