"use client";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { Conv, Doc } from "@/lib/types";
import { Brand, fileIcon, Icon, type IconName } from "./icons";

export type View = "chat" | "documents" | "uploads" | "security";
type Props = {
  view: View; convs: Conv[] | null; activeConv: string | null; docs: Doc[]; loading: boolean; uploading: number; email: string;
  onNewChat: () => void; onView: (v: View) => void; onPrefetch: (v: View) => void; onOpenConv: (id: string) => void; onRename: (id: string, title: string) => void;
  folders: { id: string; name: string }[]; activeFolder: string; onOpenFolder: (id: string) => void;
  onExport: (id: string) => void; onDelete: (id: string) => void; onOpenDoc: (d: Doc) => void; onSignOut: () => void; onClose: () => void;
};

export function groupByDay(convs: Conv[], now = new Date()): [string, Conv[]][] {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), day = 86400000;
  const names = ["Today", "Yesterday", "Previous 7 days", "Older"];
  const groups: Conv[][] = [[], [], [], []];
  for (const c of convs) { const t = new Date(c.updated_at).getTime(); groups[t >= midnight ? 0 : t >= midnight - day ? 1 : t >= midnight - 7 * day ? 2 : 3]!.push(c); }
  return names.map((n, i) => [n, groups[i]!] as [string, Conv[]]).filter(([, l]) => l.length);
}

function ConvRow({ c, active, onOpen, onRename, onExport, onDelete }: { c: Conv; active: boolean; onOpen: () => void; onRename: (t: string) => void; onExport: () => void; onDelete: () => void }) {
  const [menu, setMenu] = useState<{ top: number; left: number } | null>(null); const [editing, setEditing] = useState(false); const [title, setTitle] = useState(c.title);
  const more = useRef<HTMLButtonElement>(null); const box = useRef<HTMLDivElement>(null);
  const open = useRef(false);   // Enter closes the editor, which also blurs it: finish only once
  const refocus = useRef(false);
  const finish = (save: boolean, viaKeyboard: boolean) => {
    if (!open.current) return; open.current = false; refocus.current = viaKeyboard; setEditing(false);
    const next = title.replace(/\s+/g, " ").trim(); if (save && next && next !== c.title) onRename(next);
  };
  useEffect(() => { if (!editing && refocus.current) { refocus.current = false; more.current?.focus(); } }, [editing]);
  useEffect(() => {
    if (!menu) return;
    box.current?.querySelector("button")?.focus();
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node) && !more.current?.contains(e.target as Node)) setMenu(null); };
    const hide = () => setMenu(null);
    document.addEventListener("pointerdown", away); window.addEventListener("resize", hide);
    return () => { document.removeEventListener("pointerdown", away); window.removeEventListener("resize", hide); };
  }, [menu]);
  const act = (fn: () => void) => () => { setMenu(null); fn(); };
  if (editing) return (
    <li><form className="rename" onSubmit={(e) => { e.preventDefault(); finish(true, true); }}>
      <input autoFocus onFocus={(e) => e.target.select()} className="field" aria-label={`New name for conversation ${c.title}`} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)}
        onBlur={() => finish(true, false)} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false, true); } }} />
      <p>Enter saves, Esc cancels.</p></form></li>);
  return (
    <li className="side-row">
      <button type="button" className="nav-item" aria-current={active ? "page" : undefined} onClick={onOpen} title={c.title}><span className="truncate">{c.title}</span></button>
      <button ref={more} type="button" className="icon-btn" aria-label={`Options for conversation ${c.title}`} aria-haspopup="true" aria-expanded={!!menu}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { top: Math.min(r.bottom + 4, window.innerHeight - 180), left: Math.max(8, r.right - 200) }); }}><Icon name="more" size={18} /></button>
      {menu && <div ref={box} className="menu is-fixed" style={menu} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setMenu(null); more.current?.focus(); } }}>
        <button type="button" onClick={act(() => { setTitle(c.title); open.current = true; setEditing(true); })}><Icon name="edit" size={16} /> Rename</button>
        <button type="button" onClick={act(onExport)}><Icon name="download" size={16} /> Export as Markdown</button>
        <button type="button" className="is-danger" onClick={act(onDelete)}><Icon name="trash" size={16} /> Delete</button>
      </div>}
    </li>
  );
}

export const Sidebar = memo(function Sidebar(p: Props) {
  const groups = useMemo(() => groupByDay(p.convs ?? []), [p.convs]);
  const ready = useMemo(() => p.docs.filter((d) => d.status === "ready" || d.status === "ready_with_warnings"), [p.docs]);
  const item = (to: View, icon: IconName, label: string, count: number | string) => (
    <a className="nav-item" href={`/app?view=${to}`} aria-current={p.view === to ? "page" : undefined} onPointerEnter={() => p.onPrefetch(to)} onFocus={() => p.onPrefetch(to)}
      onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); p.onView(to); }}><Icon name={icon} size={17} /> {label}{count !== "" && <span className="count">{count}</span>}</a>);
  const name = p.email.split("@")[0] || p.email;
  return (
    <aside className="side" id="side" aria-label="Workspace">
      <div className="side-head"><Brand /><button type="button" className="icon-btn side-close" aria-label="Close menu" onClick={p.onClose}><Icon name="x" /></button></div>
      <div className="side-actions">
        <button type="button" className="btn new-chat" onClick={p.onNewChat}><Icon name="plus" size={16} /> New chat</button>
        <nav aria-label="Sections">
          {item("documents", "library", "Documents", p.loading ? "" : p.docs.length)}
          {item("uploads", "upload", "Uploads", p.uploading || "")}
          {item("security", "shield", "Security", "")}
        </nav>
      </div>
      <div className="side-scroll" tabIndex={0} role="region" aria-label="Chats and files">
        {p.convs === null ? <div className="skeleton" aria-hidden style={{ padding: "0 16px" }}><i style={{ width: "40%" }} /><i style={{ width: "85%" }} /><i style={{ width: "70%" }} /></div>
          : !p.convs.length ? <><h2 className="side-label">Chats</h2><p className="side-empty">Your questions will be kept here.</p></>
          : groups.map(([when, list]) => <div key={when}><h2 className="side-label">{when}</h2><ul>{list.map((c) => <ConvRow key={c.id} c={c} active={p.view === "chat" && p.activeConv === c.id}
              onOpen={() => p.onOpenConv(c.id)} onRename={(t) => p.onRename(c.id, t)} onExport={() => p.onExport(c.id)} onDelete={() => p.onDelete(c.id)} />)}</ul></div>)}
        {p.folders.length > 0 && <><h2 className="side-label">Folders</h2><ul>{p.folders.map((f) => <li key={f.id}><button type="button" className="nav-item" title={f.name} aria-current={p.activeFolder === f.id ? "page" : undefined} onClick={() => p.onOpenFolder(f.id)}>
          <Icon name="folder" size={16} /><span className="truncate">{f.name}</span><span className="count">{p.docs.filter((d) => d.collection_id === f.id).length}</span></button></li>)}</ul></>}
        {ready.length > 0 && <><h2 className="side-label">Ready files</h2><ul>{ready.slice(0, 6).map((d) => <li key={d.id}><button type="button" className="nav-item" title={d.display_name} onClick={() => p.onOpenDoc(d)}><Icon name={fileIcon(d.display_name)} size={16} /><span className="truncate">{d.display_name}</span></button></li>)}</ul></>}
        {!p.loading && !p.docs.length && <><h2 className="side-label">Files</h2><p className="side-empty">No files yet.</p></>}
      </div>
      <div className="account">
        <a href="/app?view=security" onClick={(e) => { e.preventDefault(); p.onView("security"); }}><span className="avatar" aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span><span><strong>{name}</strong><small>Settings and security</small></span></a>
        <button type="button" className="icon-btn" aria-label="Sign out" title="Sign out" onClick={p.onSignOut}><Icon name="logout" /></button>
      </div>
    </aside>
  );
});
