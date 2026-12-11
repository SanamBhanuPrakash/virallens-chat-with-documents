"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Focus } from "@/lib/types";

type PDF = import("pdfjs-dist").PDFDocumentProxy;
const cache = new Map<string, Promise<PDF>>();
async function loadPdf(docId: string, versionId: string): Promise<PDF> {
  const key = versionId; if (cache.has(key)) return cache.get(key)!;
  const pr = (async () => {
    // @ts-expect-error runtime URL, served from /public
    const pdfjs: any = await import(/* webpackIgnore: true */ "/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
    const s = await api<{ url: string; mime: string }>("GET", `documents/${docId}/source-url?versionId=${versionId}`);
    if (s.mime !== "application/pdf") throw new Error("not-pdf");
    const buf = await (await fetch(s.url)).arrayBuffer();
    return pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
  })();
  pr.catch(() => cache.delete(key)); cache.set(key, pr); return pr;
}

function PageView({ f, page }: { f: Focus; page: number }) {
  const wrap = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "ok" | "unavailable">("loading"); const [dims, setDims] = useState<{ w: number; h: number; scale: number } | null>(null);
  useEffect(() => {
    let cancelled = false; setState("loading");
    (async () => {
      try {
        const pdf = await loadPdf(f.documentId, f.versionId); const pg = await pdf.getPage(page); if (cancelled) return;
        const base = pg.getViewport({ scale: 1 }); const cssW = wrap.current?.clientWidth || 380; const scale = cssW / base.width; const dpr = window.devicePixelRatio || 1;
        const vp = pg.getViewport({ scale: scale * dpr }); const c = canvas.current!; c.width = vp.width; c.height = vp.height; c.style.width = `${base.width * scale}px`; c.style.height = `${base.height * scale}px`;
        await pg.render({ canvas: c, viewport: vp }).promise; if (cancelled) return;
        setDims({ w: base.width, h: base.height, scale }); setState("ok");
      } catch (e) { console.warn("page render failed", (e as Error).stack); if (!cancelled) setState("unavailable"); }
    })();
    return () => { cancelled = true; };
  }, [f.documentId, f.versionId, page]);
  const rects: { x: number; y: number; w: number; h: number }[] = Array.isArray(f.bbox) ? f.bbox.filter((r: any) => r.page === page) : [];
  return (
    <div ref={wrap} className="relative w-full">
      {state === "loading" && <div className="py-16 text-center text-sm text-ink-3">Loading page {page}…</div>}
      {state === "unavailable" && <div className="py-10 text-center text-sm text-ink-2">The page image isn't available for this file. Use the Text view.</div>}
      <div className={`relative inline-block ${state === "ok" ? "" : "hidden"}`} style={{ lineHeight: 0 }}>
        <canvas ref={canvas} className="rounded border border-rule bg-white" aria-label={`Page ${page} of ${f.docName}`} role="img" />
        {state === "ok" && dims && rects.map((r, i) => <div key={i} className="absolute rounded-[2px]" style={{ left: (r.x - 1.5) * dims.scale, top: (r.y - 1) * dims.scale, width: (r.w + 3) * dims.scale, height: (r.h + 2) * dims.scale, background: "rgba(244,212,74,.55)", mixBlendMode: "multiply" }} />)}
      </div>
      {state === "ok" && rects.length === 0 && f.excerpt && <p className="mt-2 text-xs text-ink-3">The highlight for this passage isn't located on this page. See the text view.</p>}
    </div>
  );
}

function TextView({ f, page }: { f: Focus; page: number }) {
  const [t, setT] = useState<string | null>(null); const [err, setErr] = useState(false);
  useEffect(() => { setT(null); setErr(false); api<{ text: string; mode: string }>("GET", `documents/${f.documentId}/versions/${f.versionId}/pages/${page}`).then((r) => setT(r.text)).catch(() => setErr(true)); }, [f.documentId, f.versionId, page]);
  if (err) return <p className="text-sm text-ink-2">This page's text isn't available.</p>; if (t === null) return <p className="text-sm text-ink-3">Loading…</p>;
  const hl = new Set((f.highlight?.length ? f.highlight : (f.excerpt ?? "").split("\n")).map((s) => s.trim()).filter((s) => s.length > 3));
  return <div className="text-[14px] leading-relaxed whitespace-pre-wrap break-words">{t.split("\n").map((ln, i) => <div key={i}>{hl.has(ln.trim()) ? <span className="hl">{ln}</span> : ln || " "}</div>)}</div>;
}

export function Evidence({ f, onClose, onOpenDoc, onPick }: { f: Focus | null; onClose: () => void; onOpenDoc: () => void; onPick: (c: import("@/lib/types").Cite) => void }) {
  const [page, setPage] = useState(1); const [tab, setTab] = useState<"page" | "text">("page");
  useEffect(() => { if (f) { setPage(f.page); setTab(Array.isArray(f.bbox) && f.bbox.length ? "page" : "page"); } }, [f?.documentId, f?.versionId, f?.page, f?.eid]);
  if (!f) return <div className="h-full flex items-center justify-center p-8 text-center"><div><p className="font-display text-xl">Evidence appears here</p><p className="mt-1 text-sm text-ink-2 max-w-[32ch] mx-auto">Select a numbered source in an answer to see the original page with the passage highlighted.</p></div></div>;
  const last = f.pageEnd ?? f.page;
  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="px-4 py-3 rule-b flex items-start gap-2">
        <div className="min-w-0 flex-1"><h2 className="text-base font-semibold truncate">{f.docName}</h2>
          <p className="text-xs text-ink-2 flex items-center gap-1.5 flex-wrap"><span>Version {f.versionNo}</span>{f.isCurrent === false ? <span className="text-warn">· not the current version</span> : <span>· current</span>}<button className="underline" onClick={onOpenDoc}>Document details</button></p></div>
        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close evidence">Close</button>
      </div>
      {f.siblings && f.siblings.length > 1 && <div className="px-4 py-2 rule-b flex flex-wrap gap-1.5" role="group" aria-label="Sources in this answer">{f.siblings.map((c) => <button key={c.eid} className="chip !m-0" aria-pressed={c.eid === f.eid} aria-label={`Source ${c.eid.slice(1)}`} onClick={() => onPick(c)}>{c.eid.slice(1)}</button>)}</div>}
      <div className="px-4 py-2 rule-b flex items-center gap-2 text-sm">
        <div role="tablist" aria-label="View" className="flex gap-1">{(["page", "text"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={`btn btn-sm ${tab === t ? "btn-primary" : ""}`} onClick={() => setTab(t)}>{t === "page" ? "Original page" : "Text"}</button>)}</div>
        <div className="ml-auto flex items-center gap-1"><button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">Prev</button><span className="px-1 tabular-nums" aria-live="polite">p.{page}</span><button className="btn btn-sm" onClick={() => setPage(page + 1)} aria-label="Next page">Next</button></div>
      </div>
      <div className="flex-1 min-h-0 scroll-y p-4 space-y-4">
        {page < f.page || page > last ? <p className="text-xs text-ink-3">This page is outside the cited passage (pages {f.page}{last > f.page ? `–${last}` : ""}).</p> : null}
        {tab === "page" ? <PageView f={f} page={page} /> : <TextView f={f} page={page} />}
        {f.excerpt && <figure className="rounded-md border border-rule p-3 bg-paper"><figcaption className="text-xs text-ink-3 mb-1">Passage the answer used, verbatim from the extracted text. Highlighted lines carry the claim.</figcaption><blockquote className="text-sm leading-relaxed break-words">{f.excerpt.split("\n").map((ln, i) => <div key={i}>{!f.highlight?.length || f.highlight.includes(ln) ? <span className="hl">{ln}</span> : ln}</div>)}</blockquote></figure>}
      </div>
    </div>
  );
}
