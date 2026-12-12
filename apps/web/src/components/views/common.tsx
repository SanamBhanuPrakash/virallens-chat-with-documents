"use client";
// Pieces shared by the three management screens: icons, inspector panel/drawer, confirm dialog, document facts.
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { DocumentProgress, VersionExtras } from "@virallens/shared";
import { api } from "@/lib/api";
import { ERR_TEXT, type Doc } from "@/lib/types";
import "./views.css";

const PATHS = {
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>,
  file: <><path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" /><path d="M14 3v4h4" /></>,
  upload: <path d="M12 16V5M7.5 9 12 4.5 16.5 9M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" />,
  download: <path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19h14" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  shield: <path d="M12 3 5 6v5.5c0 4.3 2.9 7.8 7 9.5 4.1-1.7 7-5.2 7-9.5V6l-7-3Z" />,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8-8M16 7l2.5 2.5M14 9l2 2" /></>,
  eye: <><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" /></>,
  eyeoff: <path d="M4 4l16 16M9.5 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M14.2 14.2a3 3 0 0 1-4.3-4.3M6.3 7.4A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9" />,
  trash: <path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l.8 12a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1l.8-12M10 11v5M14 11v5" />,
  alert: <path d="M12 4 3 19.5h18L12 4ZM12 10v4M12 17v.01" />,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  laptop: <><rect x="5" y="5" width="14" height="10" rx="1.5" /><path d="M3 19h18" /></>,
  phone: <><rect x="7" y="3" width="10" height="18" rx="2" /><path d="M11 18h2" /></>,
  chat: <path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z" />,
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4" />,
  history: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4h4M12 8v4.5l3 1.5" />,
};
export type IconName = keyof typeof PATHS;
export function Icon({ n, s = 18 }: { n: IconName; s?: number }) {
  return <svg className="ic" width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{PATHS[n]}</svg>;
}

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const extOf = (name: string) => name.toLowerCase().match(/\.(\w+)$/)?.[1] ?? "";
const TYPES: Record<string, string> = Object.fromEntries(Object.entries({
  PDF: "pdf", Word: "docx doc odt rtf", Slides: "pptx ppt odp", Spreadsheet: "xlsx xls ods csv tsv", Image: "png jpg jpeg webp gif bmp tif tiff heic svg", Email: "eml msg", Ebook: "epub",
  Text: "txt text md markdown rst tex log", "Web page": "html htm mhtml", Data: "json jsonl ndjson xml yaml yml toml ini cfg conf env properties",
  Code: "py js mjs cjs ts tsx jsx java kt swift c h cpp hpp cc cs go rs rb php sql sh bash ps1 bat css scss less vue svelte r scala dart lua pl tf proto graphql ipynb",
}).flatMap(([label, exts]) => exts.split(" ").map((e) => [e, label])));
export const typeOf = (name: string) => TYPES[extOf(name)] ?? "Other text";
export const Tag = ({ name }: { name: string }) => <span className="tag" aria-hidden="true">{(extOf(name) || "file").slice(0, 4).toUpperCase()}</span>;
export function shortDate(iso: string) {
  const d = new Date(iso), now = new Date(), y = new Date(now.getTime() - 86_400_000);
  if (d.toDateString() === now.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() && { year: "numeric" }) });
}

export const isReady = (d: Doc) => d.status === "ready" || d.status === "ready_with_warnings";
export const isBusy = (d: Doc) => d.status === "processing" || d.status === "uploading";
export const errorText = (code?: string | null, message?: string | null) => ERR_TEXT[code ?? ""] ?? message ?? "Processing failed.";
/** What the worker reports: a stage and a count. The fraction is of the current stage only, never an estimate of the whole job. */
export function progressOf(d: Doc): (DocumentProgress & { text: string; frac: number }) | null {
  const p = (d as Doc & { progress?: DocumentProgress | null }).progress; if (!p?.total) return null;
  const text = p.stage === "indexing" ? `Indexing ${p.done} of ${p.total} passages` : p.stage === "ocr" ? `Reading scanned page ${p.done} of ${p.total} with OCR` : `Reading page ${p.done} of ${p.total}`;
  return { ...p, text, frac: Math.min(1, p.done / p.total) };
}
export function StatusBadge({ doc }: { doc: Doc }) {
  if (isReady(doc)) return <span className="badge badge-ok"><Icon n="check" s={13} /> Ready</span>;
  if (doc.status === "failed") return <span className="badge badge-bad"><Icon n="alert" s={13} /> Failed</span>;
  return <span className="badge badge-busy"><Icon n="clock" s={13} /> {doc.status === "deleting" ? "Deleting" : "Reading"}</span>;
}

export type Detail = {
  id: string; current_version_id: string; collection_id: string | null;
  versions: ({ id: string; version_no: number; status: string; size_bytes: number | null; page_count: number | null; error_code: string | null; error_message: string | null; created_at: string; diagnostics: any } & VersionExtras)[];
  pages: { page_no: number; mode: string }[];
  tables: { id: string; page_start: number; page_end: number; caption: string | null }[];
};
/** GET documents/:id, refreshed when the document's status or version changes. Stale answers for another document are never returned. */
export function useDetail(doc: Doc | undefined) {
  const [s, set] = useState<{ id: string; data: Detail | null; failed: boolean }>({ id: "", data: null, failed: false });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!doc) return; let live = true;
    api<Detail>("GET", `documents/${doc.id}`).then((data) => live && set({ id: doc.id, data, failed: false })).catch(() => live && set({ id: doc.id, data: null, failed: true }));
    return () => { live = false; };
  }, [doc?.id, doc?.status, doc?.version_no, n]);
  const mine = !!doc && s.id === doc.id;
  return { detail: mine ? s.data : null, failed: mine && s.failed, reload: () => setN((x) => x + 1) };
}

export function useMedia(query: string) {
  return useSyncExternalStore((cb) => { const m = window.matchMedia(query); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => window.matchMedia(query).matches, () => false);
}
/** True when the inspector is its own column; below this it is a drawer the user opens. Matches focus.css. */
export const useWide = () => useMedia("(min-width: 1241px)");

/** The right-hand column of the shell. It is portalled into `.app` so it sits beside `.main`, wherever the view itself is rendered. */
export function Panel({ label, drawer, onClose, children }: { label: string; drawer: boolean; onClose: () => void; children: React.ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null); const panel = useRef<HTMLElement>(null);
  const [host, setHost] = useState<Element | null>(null);
  useLayoutEffect(() => { setHost(anchor.current?.closest(".app") ?? anchor.current?.parentElement ?? null); }, []);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!drawer || !host) return;
    const before = document.activeElement as HTMLElement | null; const el = panel.current;
    el?.querySelector<HTMLElement>(".insp-close")?.focus();
    const covered = window.matchMedia("(max-width: 560px)").matches ? [...host.querySelectorAll<HTMLElement>(":scope > .main, :scope > .side")].filter((x) => !x.inert) : [];
    covered.forEach((x) => (x.inert = true));
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) { e.preventDefault(); close.current(); } };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key); covered.forEach((x) => (x.inert = false));
      // give focus back only if closing the drawer would otherwise drop it on the page
      if (!document.activeElement || document.activeElement === document.body || el?.contains(document.activeElement)) before?.isConnected && before.focus({ preventScroll: true });
    };
  }, [drawer, host]);
  return <><span ref={anchor} hidden />{host && createPortal(<>
    {drawer && <button type="button" className="v-scrim" tabIndex={-1} aria-hidden="true" onClick={onClose} />}
    <aside ref={panel} className={`panel v-insp${drawer ? " is-drawer" : ""}`} aria-label={label}>{children}</aside></>, host)}</>;
}
export const CloseButton = ({ onClose }: { onClose: () => void }) => <button type="button" className="icon-btn insp-close" onClick={onClose} aria-label="Close panel"><Icon n="x" /></button>;

export function Dialog({ title, confirm, disabled, danger = true, error, onClose, onConfirm, children }: { title: string; confirm: string; disabled?: boolean; danger?: boolean; error?: string | null; onClose: () => void; onConfirm: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null); const before = useRef<HTMLElement | null>(null); const id = useId();
  useEffect(() => {
    const d = ref.current!; before.current ??= document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    (d.querySelector("input") ?? d.querySelector<HTMLElement>("[data-cancel]"))?.focus();
    return () => { const b = before.current; queueMicrotask(() => { if (d.isConnected) return; (b?.isConnected ? b : document.getElementById("page-title"))?.focus(); }); };
  }, []);
  return <dialog ref={ref} className="modal" aria-labelledby={id} onCancel={(e) => { e.preventDefault(); onClose(); }}>
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (!disabled) onConfirm(); }}>
      <h2 id={id}>{title}</h2><div className="modal-body">{children}</div>
      {error && <p className="fmsg is-error" role="alert">{error}</p>}
      <div className="modal-actions"><button type="button" className="btn" data-cancel onClick={onClose}>Cancel</button><button type="submit" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} aria-disabled={disabled}>{confirm}</button></div>
    </form>
  </dialog>;
}
