import { plainCites, removedByReason, working, type Report } from "@/lib/report";

/** What the server actually did to check one answer. Closed by default; a native disclosure, so keyboard and screen readers get it free.
 *  Every line is optional in the data, and nothing is stated that the server did not report. */
export function WhyThisAnswer({ report: r }: { report: Report }) {
  const kept = r.kept ?? [], removed = r.removed ?? [], calcs = r.calculations ?? [];
  const facts: [string, React.ReactNode][] = [];
  if (r.checkedBy) facts.push(["Checked by", r.checkedBy === "rules+model" ? "Rules and a second model" : "Rules only"]);
  if (r.documentsSearched !== undefined) facts.push(["Documents searched", r.documentsSearched]);
  if (r.passagesConsidered !== undefined) facts.push(["Passages considered", r.passagesConsidered]);
  if (r.kept) facts.push(["Statements kept", kept.length]);
  if (r.removed) facts.push(["Statements removed", removed.length]);
  return (
    <details className="mt-3 group text-sm max-w-full">
      <summary className="btn btn-ghost btn-sm !-ml-2 list-none [&::-webkit-details-marker]:hidden">
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden className="transition-transform group-open:rotate-90"><path d="M4 2l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
        Why this answer
      </summary>
      <div className="mt-2 rounded-xl border border-rule bg-surface p-3.5 space-y-3 leading-normal">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">{facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-ink-3">{k}</dt><dd className="font-medium">{v}</dd></div>)}</dl>
        {r.checkedBy === "rules" && kept.length > 0 && <p className="text-ink-2">Only the fixed rules ran (sources and numbers). No second model read it against its passages.</p>}
        {kept.length > 0 && <section><h4 className="font-semibold">Kept</h4><ul className="mt-1 list-disc pl-5 text-ink-2 space-y-1">{kept.map((k, i) => <li key={i}>{plainCites(k)}</li>)}</ul></section>}
        {removed.length > 0 && <section><h4 className="font-semibold">Removed, and why</h4><ul className="mt-1 list-disc pl-5 text-ink-2 space-y-1">{removedByReason(removed).map((x) => <li key={x.reason}>{x.reason}{x.count > 1 ? ` (${x.count} times)` : ""}</li>)}</ul></section>}
        {calcs.length > 0 && <section><h4 className="font-semibold">Calculations</h4><p className="text-ink-3 text-xs">Done by code, not by the model.</p><ul className="mt-1 space-y-1">{calcs.map((c, i) => <li key={i} className="rounded-md bg-ink/[0.05] px-2.5 py-1.5 tabular-nums">{working(c)}</li>)}</ul></section>}
      </div>
    </details>
  );
}
