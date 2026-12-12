"use client";
import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { api } from "@/lib/api";
import { loadPdf } from "@/lib/pdf";
import type { Cite, Focus } from "@/lib/types";
import { EmptyEvidenceArt } from "./art";
import { tabKeys } from "@/lib/tabKeys";

type Rect = { x: number; y: number; w: number; h: number };
const unionOf = (r: Rect[]): Rect | null => { if (!r.length) return null; const x = Math.min(...r.map((a) => a.x)), y = Math.min(...r.map((a) => a.y)), x1 = Math.max(...r.map((a) => a.x + a.w)), y1 = Math.max(...r.map((a) => a.y + a.h)); return { x, y, w: x1 - x, h: y1 - y }; };

/* The desk is dark in every theme: text on it must use fixed light colours, never theme tokens such as `paper`. */
/** Original page with the marker drawn on it, plus a magnified "Lens" crop of exactly the cited region. */
function PageView({ f, page, onReady, onFallback }: { f: Focus; page: number; onReady: (el: HTMLElement | null) => void; onFallback: () => void }) {
  const wrap = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null); const lens = useRef<HTMLCanvasElement>(null); const sheet = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => { const el = wrap.current; if (!el) return; const ro = new ResizeObserver(() => setWidth(Math.round(el.clientWidth / 24) * 24)); ro.observe(el); return () => ro.disconnect(); }, []);
  const [state, setState] = useState<"loading" | "ok" | "unavailable" | "error">("loading"); const [retry, setRetry] = useState(0); const [dims, setDims] = useState<{ scale: number } | null>(null); const [hasLens, setHasLens] = useState(false);
  const rects: Rect[] = Array.isArray(f.bbox) ? f.bbox.filter((r: any) => r.page === page) : [];
  useEffect(() => {
    if (width < 120) return;   // pane not visible yet
    let cancelled = false; setState("loading"); setHasLens(false);
    (async () => {
      try {
        const pdf = await loadPdf(f.documentId, f.versionId); const pg = await pdf.getPage(page); if (cancelled) return;
        const base = pg.getViewport({ scale: 1 }); const cssW = Math.min(width, 760); const scale = cssW / base.width; const dpr = Math.min(2, window.devicePixelRatio || 1);
        const c = canvas.current!; const vp = pg.getViewport({ scale: scale * dpr }); c.width = vp.width; c.height = vp.height; c.style.width = `${base.width * scale}px`; c.style.height = `${base.height * scale}px`;
        await pg.render({ canvas: c, viewport: vp }).promise; if (cancelled) return;
        setDims({ scale }); setState("ok");
        const u = unionOf(rects);
        if (u && lens.current) {   // magnified crop: re-render at 2.6x and copy only the cited region (+ padding)
          const S = 2.6; const big = document.createElement("canvas"); const bv = pg.getViewport({ scale: S }); big.width = bv.width; big.height = bv.height;
          await pg.render({ canvas: big, viewport: bv }).promise; if (cancelled) return;
          const pad = 30; const sx = Math.max(0, (u.x - pad) * S), sy = Math.max(0, (u.y - pad) * S), sw = Math.min(big.width - sx, (u.w + pad * 2) * S), sh = Math.min(big.height - sy, (u.h + pad * 2) * S);
          const L = lens.current; const outW = Math.min(sw, 760); const k = outW / sw; L.width = outW; L.height = Math.max(1, sh * k);
          const g = L.getContext("2d")!; g.drawImage(big, sx, sy, sw, sh, 0, 0, L.width, L.height);
          g.globalCompositeOperation = "multiply"; g.fillStyle = "rgba(244,212,74,.62)";
          for (const r of rects) g.fillRect(((r.x - 1.5) * S - sx) * k, ((r.y - 1) * S - sy) * k, ((r.w + 3) * S) * k, ((r.h + 2) * S) * k);
          setHasLens(true);
        }
        requestAnimationFrame(() => onReady(sheet.current));
      } catch (e) { const notPdf = (e as Error).message === "not-pdf"; if (!notPdf) console.warn("page render failed", (e as Error).message); if (!cancelled) setState(notPdf ? "unavailable" : "error"); }
    })();
    return () => { cancelled = true; };
  }, [f.documentId, f.versionId, page, f.eid, width, retry]);
  return (
    <div ref={wrap} className="w-full">
      {state === "loading" && <div className="py-24 text-center text-sm text-[#e6ece7]/80"><div className="mx-auto w-10 h-14 rounded-[3px] relative overflow-hidden bg-[var(--page-white)] mb-3"><div className="scan-line" /></div>Opening page {page}…</div>}
      {state === "error" && <div role="alert" className="py-12 text-center text-sm text-[#e6ece7]/85">The original page could not be loaded. The passage this answer used is below.<br /><button className="underline mt-2" onClick={() => setRetry((n) => n + 1)}>Try again</button></div>}
      {state === "unavailable" && <div className="py-12 text-center text-sm text-[#e6ece7]/85">There is no page preview for this file type. You can read the extracted text.<br /><button className="underline mt-2" onClick={() => onFallback()}>Show the text</button></div>}
      <div className={state === "ok" ? "" : "hidden"}>
        <motion.div ref={sheet} initial={{ opacity: 0, y: 18, rotate: -0.8 }} animate={{ opacity: 1, y: 0, rotate: 0 }} transition={{ duration: 0.6, ease: [0.32, 0.72, 0, 1] }} className="relative inline-block paper-shadow rounded-[2px]" style={{ lineHeight: 0 }}>
          <canvas ref={canvas} className="bg-white block" aria-label={`Page ${page} of ${f.docName}`} role="img" />
          {state === "ok" && dims && rects.map((r, i) => <div key={`${f.eid}-${page}-${i}`} className="absolute rounded-[2px] origin-left" style={{ left: (r.x - 1.5) * dims.scale, top: (r.y - 1) * dims.scale, width: (r.w + 3) * dims.scale, height: (r.h + 2) * dims.scale, background: "rgba(244,212,74,.6)", mixBlendMode: "multiply", animation: `hl-rect .7s var(--ease) ${0.25 + i * 0.12}s backwards` }} />)}
        </motion.div>
        {state === "ok" && rects.length === 0 && f.excerpt && <p className="mt-2 text-xs text-[#e6ece7]/80">The highlight for this passage isn't located on this page. See the Text view.</p>}
      </div>
      <style>{`@keyframes hl-rect{from{transform:scaleX(0)}to{transform:scaleX(1)}}`}</style>
      {/* one persistent canvas: drawn off-DOM-flow first, revealed once it has content */}
      <motion.figure initial={false} animate={hasLens ? { opacity: 1, y: 0 } : { opacity: 0, y: 14 }} transition={{ delay: 0.5, duration: 0.6, ease: [0.32, 0.72, 0, 1] }} className={`mt-5 rounded-xl overflow-hidden ring-1 ring-white/15 bg-[var(--page-white)] ${hasLens ? "" : "hidden"}`}>
        <figcaption className="px-3 py-1.5 text-[11.5px] flex items-center gap-1.5" style={{ background: "#0e1713", color: "#cfd8d2" }}><svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden><circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.6" /><path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>Lens: the cited line, magnified</figcaption>
        <canvas ref={lens} className="block w-full h-auto" aria-label="Magnified view of the cited passage" role="img" />
      </motion.figure>
    </div>
  );
}

function TextView({ f, page }: { f: Focus; page: number }) {
  const [t, setT] = useState<string | null>(null); const [err, setErr] = useState(false);
  useEffect(() => { setT(null); setErr(false); api<{ text: string }>("GET", `documents/${f.documentId}/versions/${f.versionId}/pages/${page}`).then((r) => setT(r.text)).catch(() => setErr(true)); }, [f.documentId, f.versionId, page]);
  if (err) return <p className="text-sm text-[#e6ece7]/85">This page's text isn't available.</p>; if (t === null) return <p className="text-sm text-[#e6ece7]/60">Loading…</p>;
  const hl = new Set((f.highlight?.length ? f.highlight : f.terms?.length ? [] : (f.excerpt ?? "").split("\n")).map((s) => s.trim()).filter((s) => s.length > 3));
  const hasTerm = (ln: string) => !!f.terms?.length && f.terms.some((x) => ln.toLowerCase().includes(x));
  return <div className="rounded-md p-4 text-[14px] leading-relaxed whitespace-pre-wrap break-words" style={{ background: "var(--page-white)", color: "#1b2620" }}>{t.split("\n").map((ln, i) => <div key={i}>{hl.has(ln.trim()) ? <span className="hl-draw">{ln}</span> : ln || " "}</div>)}</div>;
}

export function Evidence({ f, onClose, onOpenDoc, onPick }: { f: Focus | null; onClose: () => void; onOpenDoc: () => void; onPick: (c: Cite) => void }) {
  const [page, setPage] = useState(1); const [tab, setTab] = useState<"page" | "text">("page"); const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (f) { setPage(f.page); setTab(f.tab ?? "page"); } }, [f?.documentId, f?.versionId, f?.page, f?.eid, f?.tab]);
  // page count of the shown version, so "next" stops at the last page (unknown for superseded versions)
  const [count, setCount] = useState(Infinity);
  useEffect(() => {
    setCount(Infinity); if (!f) return; let live = true;
    api<{ current_version_id: string; pages?: unknown[] }>("GET", `documents/${f.documentId}`).then((d) => { if (live && d.current_version_id === f.versionId && d.pages?.length) setCount(d.pages.length); }).catch(() => {});
    return () => { live = false; };
  }, [f?.documentId, f?.versionId]);
  useEffect(() => {
    // defaultPrevented: the arrow already moved a tab, so it must not also turn the page
    const h = (e: KeyboardEvent) => { if (e.defaultPrevented || !f || (e.target as HTMLElement)?.closest("input,textarea,select,dialog")) return; if (e.key === "ArrowRight" || e.key === "]") setPage((p) => Math.min(count, p + 1)); if (e.key === "ArrowLeft" || e.key === "[") setPage((p) => Math.max(1, p - 1)); };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [f, count]);
  const reveal = (el: HTMLElement | null) => { const sc = scroller.current; if (!sc || !el) return; const hlEl = el.querySelector<HTMLElement>("div.absolute"); if (hlEl) sc.scrollTo({ top: Math.max(0, hlEl.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 120), behavior: "smooth" }); };
  if (!f) return (
    <div className="desk h-full flex items-center justify-center p-8 text-center" style={{ background: "var(--c-desk)", color: "#e6ece7" }}>
      <div><EmptyEvidenceArt className="w-52 mx-auto" /><p className="font-display text-2xl font-bold mt-1">The evidence desk</p><p className="mt-1 text-sm opacity-85 max-w-[30ch] mx-auto">Click a numbered source in an answer. The original page opens here with the line it used marked in yellow.</p></div>
    </div>);
  const last = f.pageEnd ?? f.page;
  return (
    <div className="desk h-full flex flex-col min-h-0" style={{ background: "var(--c-desk)", color: "#e6ece7" }}>
      <div className="px-4 py-3 flex items-start gap-2 border-b border-white/10">
        <div className="min-w-0 flex-1"><h2 className="text-base font-bold truncate">{f.docName}</h2>
          <p className="text-xs opacity-85 flex items-center gap-1.5 flex-wrap"><span>Version {f.versionNo}</span>{f.isCurrent === false ? <span style={{ color: "#f0be55" }}>· not the current version</span> : <span>· current</span>}<button className="underline" onClick={onOpenDoc}>Document details</button></p></div>
        <button className="btn btn-ghost btn-sm !text-[#e6ece7] hover:!bg-white/10" onClick={onClose} aria-label="Close evidence">Close</button>
      </div>
      {f.siblings && f.siblings.length > 1 && <div className="px-4 py-2 border-b border-white/10 flex flex-wrap items-center gap-1.5" role="group" aria-label="Sources in this answer"><span className="text-xs opacity-80 mr-1">Sources</span>{f.siblings.map((c) => <button key={c.eid} className="chip !m-0" aria-pressed={c.eid === f.eid} aria-label={`Source ${c.eid.slice(1)}`} onClick={() => onPick(c)}>{c.eid.slice(1)}</button>)}</div>}
      <div className="px-4 py-2 border-b border-white/10 flex items-center gap-2 text-sm">
        <div role="tablist" aria-label="View" className="flex gap-1">{(["page", "text"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} tabIndex={tab === t ? 0 : -1} onKeyDown={(e) => { tabKeys(e); if (e.defaultPrevented) e.stopPropagation(); /* arrows move tabs here, not pages; other shortcuts still work */ }} className={`btn btn-sm ${tab === t ? "!bg-[#f4d44a] !text-[#14201a] !border-[#f4d44a]" : "!bg-transparent !text-[#e6ece7] !border-white/20"}`} onClick={() => setTab(t)}>{t === "page" ? "Original page" : "Text"}</button>)}</div>
        <div className="ml-auto flex items-center gap-1"><button className="btn btn-sm !bg-transparent !text-[#e6ece7] !border-white/20" disabled={page <= 1} onClick={() => setPage(page - 1)} aria-label="Previous page">←</button><span className="px-1 tabular-nums min-w-9 text-center" aria-live="polite">p.{page}</span><button className="btn btn-sm !bg-transparent !text-[#e6ece7] !border-white/20" disabled={page >= count} onClick={() => setPage(page + 1)} aria-label="Next page">→</button></div>
      </div>
      <div ref={scroller} tabIndex={0} role="region" aria-label="Evidence page" className="flex-1 min-h-0 scroll-y p-4 space-y-4" style={{ scrollbarColor: "#34453b transparent" }}>
        {(page < f.page || page > last) && <p className="text-xs opacity-80">This page is outside the cited passage (pages {f.page}{last > f.page ? `–${last}` : ""}).</p>}
        {tab === "page" ? <PageView f={f} page={page} onReady={reveal} onFallback={() => setTab("text")} /> : <TextView f={f} page={page} />}
        {f.excerpt && <figure className="rounded-xl p-3.5" style={{ background: "var(--page-white)", color: "#1b2620" }}><figcaption className="text-[11.5px] opacity-80 mb-1.5">The passage this answer used, as extracted. Yellow lines carry the claim.</figcaption>
          <blockquote className="text-[13.5px] leading-relaxed break-words">{f.excerpt.split("\n").map((ln, i) => <div key={i}>{!f.highlight?.length || f.highlight.includes(ln) ? <span className="hl">{ln}</span> : ln}</div>)}</blockquote></figure>}
      </div>
    </div>
  );
}
