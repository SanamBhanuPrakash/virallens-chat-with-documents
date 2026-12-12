"use client";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { loadPdf } from "@/lib/pdf";
import { downloadOriginal } from "@/lib/download";
import { useToast } from "@/lib/toast";
import type { Cite, Focus } from "@/lib/types";
import { fileIcon, Icon } from "./icons";

type Rect = { x: number; y: number; w: number; h: number; page: number };
const union = (r: Rect[]) => { if (!r.length) return null; const x = Math.min(...r.map((a) => a.x)), y = Math.min(...r.map((a) => a.y)); return { x, y, w: Math.max(...r.map((a) => a.x + a.w)) - x, h: Math.max(...r.map((a) => a.y + a.h)) - y }; };
const Placeholder = () => <div className="loading" aria-hidden>{[46, 92, 88, 95, 70, 90, 84, 62].map((w, i) => <span key={i} style={{ width: `${w}%` }} />)}</div>;

/** The original page with the cited lines marked on it, plus a magnified crop of exactly that region. */
function PageImage({ f, page, onReady, onFallback }: { f: Focus; page: number; onReady: (el: HTMLElement | null) => void; onFallback: () => void }) {
  const sheet = useRef<HTMLDivElement>(null); const canvas = useRef<HTMLCanvasElement>(null); const lens = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => { const el = sheet.current; if (!el) return; const ro = new ResizeObserver(() => { if (el.clientWidth) setWidth(Math.ceil(el.clientWidth / 80) * 80); }); ro.observe(el); return () => ro.disconnect(); }, []);
  const [state, setState] = useState<"loading" | "ok" | "unavailable" | "error">("loading"); const [retry, setRetry] = useState(0); const [size, setSize] = useState<{ w: number; h: number } | null>(null); const [hasLens, setHasLens] = useState(false);
  const rects: Rect[] = Array.isArray(f.bbox) ? f.bbox.filter((r: any) => r.page === page) : [];
  useEffect(() => { setState("loading"); setHasLens(false); }, [f.documentId, f.versionId, page]);
  useEffect(() => {
    if (width < 120) return;   // panel not visible yet
    let cancelled = false; let task: { cancel: () => void } | undefined;
    (async () => {
      try {
        const pdf = await loadPdf(f.documentId, f.versionId); const pg = await pdf.getPage(page); if (cancelled) return;
        const base = pg.getViewport({ scale: 1 }); const scale = (Math.min(width, 640) / base.width) * Math.min(2, window.devicePixelRatio || 1);
        const vp = pg.getViewport({ scale });
        // drawn off screen first, then copied in one step: a resize never shows a blank page
        const off = document.createElement("canvas"); off.width = vp.width; off.height = vp.height;
        const render = pg.render({ canvas: off, viewport: vp }); task = render; await render.promise; if (cancelled) return;
        const c = canvas.current!; c.width = off.width; c.height = off.height; c.getContext("2d")!.drawImage(off, 0, 0);
        setSize({ w: base.width, h: base.height }); setState("ok");
        const u = union(rects);
        if (u && lens.current) {   // magnified crop: re-render larger and copy only the cited region (+ padding)
          const S = 2.6; const big = document.createElement("canvas"); const bv = pg.getViewport({ scale: S }); big.width = bv.width; big.height = bv.height;
          await pg.render({ canvas: big, viewport: bv }).promise; if (cancelled) return;
          const pad = 30; const sx = Math.max(0, (u.x - pad) * S), sy = Math.max(0, (u.y - pad) * S), sw = Math.min(big.width - sx, (u.w + pad * 2) * S), sh = Math.min(big.height - sy, (u.h + pad * 2) * S);
          const L = lens.current; const outW = Math.min(sw, 760); const k = outW / sw; L.width = outW; L.height = Math.max(1, sh * k);
          const g = L.getContext("2d")!; g.drawImage(big, sx, sy, sw, sh, 0, 0, L.width, L.height);
          g.globalCompositeOperation = "multiply"; g.fillStyle = "rgba(255,208,64,.55)";
          for (const r of rects) g.fillRect(((r.x - 1.5) * S - sx) * k, ((r.y - 1) * S - sy) * k, (r.w + 3) * S * k, (r.h + 2) * S * k);
          setHasLens(true);
        }
        requestAnimationFrame(() => onReady(sheet.current));
      } catch (e) {
        if (cancelled || (e as Error).name === "RenderingCancelledException") return;
        const notPdf = (e as Error).message === "not-pdf"; if (!notPdf) console.warn("page render failed", (e as Error).message);
        setState(notPdf ? "unavailable" : "error");
      }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [f.documentId, f.versionId, page, f.eid, width, retry]);
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  return (
    <>
      {state === "error" && <p role="alert" className="notice">The original page could not be loaded. The passage this answer used is below. <button type="button" className="link" onClick={() => { setState("loading"); setRetry((n) => n + 1); }}>Try again</button></p>}
      {state === "unavailable" && <p className="notice">There is no page preview for this file type. <button type="button" className="link" onClick={onFallback}>Show the text</button></p>}
      <div ref={sheet} className="pg-canvas" hidden={state === "error" || state === "unavailable"} style={size ? { aspectRatio: `${size.w} / ${size.h}` } : undefined}>
        <canvas ref={canvas} role="img" aria-label={`Page ${page} of ${f.docName}`} />
        {state === "ok" && size && rects.map((r, i) => <i key={`${f.eid}-${page}-${i}`} data-hl style={{ left: pct(r.x - 1.5, size.w), top: pct(r.y - 1, size.h), width: pct(r.w + 3, size.w), height: pct(r.h + 2, size.h) }} />)}
        {state === "loading" && <><Placeholder /><span className="sr-only" role="status">Opening page {page}</span></>}
      </div>
      {state === "ok" && rects.length === 0 && f.excerpt && <p className="desk-note">The highlight for this passage isn’t located on this page. See the text view.</p>}
      <figure className="paper-card" hidden={!hasLens}><figcaption>The cited line, magnified</figcaption><canvas ref={lens} role="img" aria-label="Magnified view of the cited passage" /></figure>
    </>
  );
}

function PageText({ f, page, onReady }: { f: Focus; page: number; onReady: (el: HTMLElement | null) => void }) {
  const [t, setT] = useState<string | null>(null); const [err, setErr] = useState(false); const el = useRef<HTMLDivElement>(null);
  useEffect(() => { let live = true; setT(null); setErr(false); api<{ text: string }>("GET", `documents/${f.documentId}/versions/${f.versionId}/pages/${page}`).then((r) => { if (live) { setT(r.text); requestAnimationFrame(() => onReady(el.current)); } }).catch(() => live && setErr(true)); return () => { live = false; }; }, [f.documentId, f.versionId, page]);
  if (err) return <p className="notice">This page’s text isn’t available.</p>;
  if (t === null) return <div className="pg-canvas" aria-label="Loading"><Placeholder /></div>;
  const hl = new Set((f.highlight?.length ? f.highlight : f.terms?.length ? [] : (f.excerpt ?? "").split("\n")).map((s) => s.trim()).filter((s) => s.length > 3));
  // a summary's excerpt is not cut on line boundaries: mark every line that is part of it, or holds it
  const flat = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase(); const ex = f.from === "summary" ? flat(f.excerpt ?? "") : "";
  const inExcerpt = (ln: string) => { const l = flat(ln); return !!ex && l.length > 3 && ((l.length >= 12 && ex.includes(l)) || l.includes(ex)); };
  const hasTerm = (ln: string) => !!f.terms?.length && f.terms.some((x) => ln.toLowerCase().includes(x));
  return <div ref={el} className="pg text-view">{t.split("\n").map((ln, i) => <div key={i}>{hl.has(ln.trim()) || hasTerm(ln) || inExcerpt(ln) ? <mark className="hl" data-hl>{ln}</mark> : ln}</div>)}</div>;
}

export default function SourcePanel({ f, onClose, onOpenDoc, onPick }: { f: Focus; onClose: () => void; onOpenDoc: () => void; onPick: (c: Cite) => void }) {
  const toast = useToast();
  const [page, setPage] = useState(f.page); const [tab, setTab] = useState<"page" | "text">(f.tab ?? "page"); const desk = useRef<HTMLDivElement>(null);
  useEffect(() => { setPage(f.page); setTab(f.tab ?? "page"); }, [f.documentId, f.versionId, f.page, f.eid, f.tab]);
  // page count of the shown version, so "next" stops at the last page (unknown for superseded versions)
  const [count, setCount] = useState(Infinity);
  useEffect(() => {
    setCount(Infinity); let live = true;
    api<{ current_version_id: string; pages?: unknown[] }>("GET", `documents/${f.documentId}`).then((d) => { if (live && d.current_version_id === f.versionId && d.pages?.length) setCount(d.pages.length); }).catch(() => {});
    return () => { live = false; };
  }, [f.documentId, f.versionId]);
  useEffect(() => {
    // defaultPrevented: the arrow was already used (menu, tabs), so it must not also turn the page
    const h = (e: KeyboardEvent) => { if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest("input,textarea,select,dialog")) return; if (e.key === "ArrowRight" || e.key === "]") setPage((p) => Math.min(count, p + 1)); if (e.key === "ArrowLeft" || e.key === "[") setPage((p) => Math.max(1, p - 1)); };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [count]);
  const reveal = (el: HTMLElement | null) => {
    const sc = desk.current; const mark = el?.querySelector<HTMLElement>("[data-hl]"); if (!sc || !mark) return;
    const top = mark.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
    if (top > sc.clientHeight * 0.65) sc.scrollTo({ top: top - sc.clientHeight * 0.3, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  useEffect(() => { desk.current?.scrollTo({ top: 0 }); }, [f.documentId, page, tab]);
  const end = f.pageEnd ?? f.page; const outside = page < f.page || page > end;
  const marked = !outside && !!(f.highlight?.length || f.excerpt || f.terms?.length || (Array.isArray(f.bbox) && f.bbox.length));
  const download = () => downloadOriginal(f.documentId).then((n) => toast(`Saved “${n}”`, { tone: "ok" })).catch(() => toast("Couldn't download the file. Try again.", { tone: "bad" }));
  return (
    <>
      <div className="panel-head">
        <Icon name={fileIcon(f.docName)} size={20} />
        <div><h2 id="src-title" title={f.docName}>{f.docName}</h2><p>Version {f.versionNo} · {f.isCurrent === false ? "not the current version" : "current version"} · <button type="button" className="link" onClick={onOpenDoc}>Document details</button></p></div>
        <button type="button" className="icon-btn" aria-label="Download original" title="Download original" onClick={download}><Icon name="download" size={18} /></button>
        <button type="button" className="icon-btn" id="panel-close" aria-label="Close panel" onClick={onClose}><Icon name="x" /></button>
      </div>
      <div className="panel-tools">
        {f.siblings?.map((c) => <button key={c.eid} type="button" className="tab" aria-pressed={c.eid === f.eid} onClick={() => onPick(c)}>Source {c.eid.slice(1)}</button>)}
        <span className="spacer" />
        {(["page", "text"] as const).map((t) => <button key={t} type="button" className="tab" aria-pressed={tab === t} onClick={() => setTab(t)}>{t === "page" ? "Original" : "Text"}</button>)}
        <span className="pager">
          <button type="button" className="icon-btn" aria-label="Previous page" disabled={page <= 1} onClick={() => setPage(page - 1)}><Icon name="left" size={16} /></button>
          <span aria-live="polite">Page {page}{count !== Infinity ? ` of ${count}` : ""}</span>
          <button type="button" className="icon-btn" aria-label="Next page" disabled={page >= count} onClick={() => setPage(page + 1)}><Icon name="right" size={16} /></button>
        </span>
      </div>
      <div ref={desk} className="desk" tabIndex={0} role="region" aria-label={`${f.docName}, page ${page}`}>
        {outside && <p className="desk-note">This page is outside the cited passage (pages {f.page}{end > f.page ? `–${end}` : ""}).</p>}
        {tab === "page" ? <PageImage f={f} page={page} onReady={reveal} onFallback={() => setTab("text")} /> : <PageText f={f} page={page} onReady={reveal} />}
        {f.excerpt && <figure className="paper-card"><figcaption>{f.from === "summary" ? "The passage this summary point came from" : "The passage this answer used, as extracted"}</figcaption>
          <blockquote style={{ margin: 0 }}>{f.excerpt.split("\n").map((ln, i) => <div key={i}>{!f.highlight?.length || f.highlight.includes(ln) ? <mark className="hl">{ln}</mark> : ln}</div>)}</blockquote></figure>}
      </div>
      <p className="panel-foot">{marked ? <><span className="swatch" aria-hidden /><span>{f.terms?.length ? "Highlighted text matches your search." : f.from === "summary" ? "Highlighted text is what the summary point rests on." : "Highlighted text is what the answer rests on."}</span></> : <><Icon name="info" size={16} /><span>{f.from === "summary" ? "The summary point does not cite this page." : "Nothing on this page is cited by the answer."}</span></>}</p>
    </>
  );
}
