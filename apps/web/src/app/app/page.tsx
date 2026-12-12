"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { api, ApiError } from "@/lib/api";
import { streamChat } from "@/lib/sse";
import { useUploads } from "@/lib/useUploads";
import { useTheme } from "@/lib/theme";
import { ToastProvider, useToast } from "@/lib/toast";
import type { Cite, Conv, Doc, Focus, Msg, SearchHit } from "@/lib/types";
import { Library } from "@/components/Library";
import { Chat } from "@/components/Chat";
import { Evidence } from "@/components/Evidence";
import { Palette, type Cmd } from "@/components/Palette";
import { Wordmark } from "@/components/art";
import { CollisionDialog, DocDialog, SettingsDialog } from "@/components/Dialogs";
import { ManageDialog } from "@/components/Manage";

type Pane = "library" | "chat" | "evidence";
type Coll = { id: string; name: string; documents: number };
const SAMPLES = ["Master Services Agreement.pdf", "Annual Report 2024.pdf", "Travel Policy.txt"];
async function sampleFile(src: string, as?: string) { const r = await fetch(`/samples/${encodeURIComponent(src)}`); if (!r.ok) throw new Error("sample missing"); return new File([await r.blob()], as ?? src); }

export default function Page() { return <ToastProvider><Workspace /></ToastProvider>; }

function Workspace() {
  const router = useRouter(); const toast = useToast(); const { theme, cycle } = useTheme();
  const [email, setEmail] = useState<string | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]); const [loading, setLoading] = useState(true); const [loadFailed, setLoadFailed] = useState(false);
  const [convs, setConvs] = useState<Conv[]>([]); const [collections, setCollections] = useState<Coll[]>([]); const [collection, setCollection] = useState<string | null>(null);
  const [conv, setConv] = useState<string | null>(null); const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false); const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<Focus | null>(null); const [pane, setPane] = useState<Pane>("chat");
  const [openDoc, setOpenDoc] = useState<Doc | null>(null); const [settings, setSettings] = useState(false); const [dev, setDev] = useState<string | null>(null); const [palette, setPalette] = useState(false); const [manage, setManage] = useState(false); const [waking, setWaking] = useState(false);
  const abort = useRef<AbortController | null>(null); const lastQ = useRef(""); const composer = useRef<HTMLTextAreaElement>(null);

  const loadDocs = useCallback(async () => { try { const r = await api<{ documents: Doc[] }>("GET", "documents"); setDocs(r.documents); setLoadFailed(false); } catch (e) { if (e instanceof ApiError && e.status === 401) router.replace("/"); else setLoadFailed(true); } finally { setLoading(false); } }, [router]);
  const loadConvs = useCallback(() => api<{ conversations: Conv[] }>("GET", "conversations").then((r) => setConvs(r.conversations)).catch(() => {}), []);
  const loadColls = useCallback(() => api<{ collections: Coll[] }>("GET", "collections").then((r) => setCollections(r.collections)).catch(() => {}), []);
  const uploads = useUploads(() => { loadDocs(); loadColls(); toast("Uploaded. Reading it now.", { tone: "ok" }); });
  useEffect(() => { api<{ user: { email: string } }>("GET", "auth/me").then((r) => setEmail(r.user.email)).catch(() => router.replace("/")); loadDocs(); loadConvs(); loadColls(); api<any>("GET", "usage").then((u) => setDev(u.ai?.llmMock ? "Development mode: built-in test model, no real AI provider" : u.ai?.embeddingsLocal ? "Keyword search only: semantic embeddings are off on this server (answers still use the real model)" : null)).catch(() => {}); }, [loadDocs, loadConvs, loadColls, router]);
  useEffect(() => { const h = (e: Event) => setWaking(!!(e as CustomEvent).detail); window.addEventListener("vl-waking", h); return () => window.removeEventListener("vl-waking", h); }, []);
  useEffect(() => { if (!docs.some((d) => d.status === "processing" || d.status === "uploading")) return; const t = setInterval(loadDocs, 1500); return () => clearInterval(t); }, [docs, loadDocs]);

  const ready = useMemo(() => docs.filter((d) => d.status === "ready" || d.status === "ready_with_warnings"), [docs]);
  const scope = useMemo(() => {
    if (selected.size) return { type: "documents" as const, ids: [...selected].filter((id) => ready.some((d) => d.id === id)) };
    if (collection) return { type: "collection" as const, id: collection };
    return { type: "all" as const };
  }, [selected, ready, collection]);
  const scopeLabel = loading || (loadFailed && !docs.length) ? "your documents" : scope.type === "all" ? `all ${ready.length} ready document${ready.length === 1 ? "" : "s"}` : scope.type === "collection" ? `the “${collections.find((c) => c.id === collection)?.name ?? "collection"}” collection` : `${scope.ids.length} selected document${scope.ids.length === 1 ? "" : "s"}`;
  const suggestions = useMemo(() => { const pool = (selected.size ? ready.filter((d) => selected.has(d.id)) : ready).flatMap((d) => (d.diagnostics?.suggestions as string[] | undefined) ?? []); return pool.slice(0, 4); }, [ready, selected]);

  const openConv = useCallback(async (id: string) => {
    setConv(id); setPane("chat"); setFocus(null);
    try {
      const r = await api<{ messages: any[] }>("GET", `conversations/${id}`);
      setMsgs(r.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, outcome: m.outcome, redacted: m.redacted, citations: (m.citations ?? []).map((c: any): Cite => ({ eid: c.eid, documentId: c.document_id, versionId: c.version_id, docName: c.doc_name, versionNo: c.version_no, pageStart: c.page_start, pageEnd: c.page_end, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight ?? undefined, isCurrent: c.is_current })) })));
    } catch { setMsgs([]); toast("Couldn't open that conversation. Try again.", { tone: "bad" }); }
  }, [toast]);
  const newChat = useCallback(() => { setConv(null); setMsgs([]); setFocus(null); setPane("chat"); setTimeout(() => composer.current?.focus(), 50); }, []);
  const delConv = async (id: string) => { try { await api("DELETE", `conversations/${id}`); } catch { toast("Couldn't delete the conversation. Try again.", { tone: "bad" }); return; } if (conv === id) newChat(); loadConvs(); toast("Conversation deleted"); };

  const openCite = (c: Cite, siblings: Cite[] = []) => { setFocus({ documentId: c.documentId, versionId: c.versionId, docName: c.docName, versionNo: c.versionNo, page: c.pageStart, pageEnd: c.pageEnd, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight, isCurrent: c.isCurrent, eid: c.eid, siblings }); setPane("evidence"); };
  const openDocPage = (d: any, page: number) => { setFocus({ documentId: d.id, versionId: d.current_version_id, docName: d.display_name, versionNo: d.versions?.[0]?.version_no ?? d.version_no ?? 1, page, isCurrent: true }); setPane("evidence"); };

  const openSearchHit = (h: SearchHit, query: string) => {
    const terms = query.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((x) => x.length >= 3);
    setFocus({ documentId: h.documentId, versionId: h.versionId, docName: h.name, versionNo: h.versionNo, page: h.page, pageEnd: h.pageEnd, isCurrent: true, terms, tab: "text" }); setPane("evidence");
  };
  const openByName = (id: string) => { const d = docs.find((x) => x.id === id); if (d) setOpenDoc(d); };
  const ask = useCallback(async (question: string) => {
    lastQ.current = question; setBusy(true);
    const uid = crypto.randomUUID(), aid = crypto.randomUUID();
    setMsgs((m) => [...m.filter((x) => !x.error), { id: uid, role: "user", content: question, citations: [] }, { id: aid, role: "assistant", content: "", citations: [], draft: true, phase: "searching", question }]);
    const upd = (p: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, ...p } : x)));
    const ac = new AbortController(); abort.current = ac;
    try {
      let cid = conv;
      if (!cid) { const c = await api<Conv>("POST", "conversations", { scope }); cid = c.id; setConv(cid); }
      const { ticket } = await api<{ ticket: string }>("POST", `conversations/${cid}/ticket`);
      let text = "";
      await streamChat(ticket, { conversationId: cid, question, scope }, ({ event, data }: any) => {
        if (event === "status") upd({ phase: data.phase });
        else if (event === "reset") { text = ""; upd({ content: "" }); }
        else if (event === "delta") { text += data.text; upd({ content: text }); }
        else if (event === "citations_verified") upd({ id: data.messageId, draft: false, justVerified: true, content: data.text, outcome: data.outcome, citations: data.citations.map((c: Cite) => ({ ...c, isCurrent: true })) });
        else if (event === "abstained") upd({ id: data.messageId, draft: false, content: data.text, outcome: "insufficient" });
        else if (event === "revoked") upd({ id: data.messageId, draft: false, content: data.text, outcome: "revoked", citations: [] });
        else if (event === "error") upd({ draft: false, content: "", error: data.message });
      }, ac.signal);
    } catch (e: any) { if (e?.name === "AbortError") upd({ draft: false, content: "", error: "Stopped." }); else upd({ draft: false, content: "", error: e?.message ?? "Something went wrong." }); }
    finally { setBusy(false); abort.current = null; loadConvs(); }
  }, [conv, scope, loadConvs]);

  const feedback = async (m: Msg, r: 1 | -1) => { setMsgs((xs) => xs.map((x) => (x.id === m.id ? { ...x, feedback: r } : x))); await api("POST", `messages/${m.id}/feedback`, { rating: r }).catch(() => {}); };
  const signOut = async () => { await api("POST", "auth/logout").catch(() => {}); router.replace("/"); };
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const createCollection = async (name: string) => { try { await api("POST", "collections", { name }); await loadColls(); toast(`Collection “${name}” created`, { tone: "ok" }); } catch { toast("Couldn't create the collection", { tone: "bad" }); } };
  const loadSamples = async () => { try { uploads.start(await Promise.all(SAMPLES.map((n) => sampleFile(n)))); toast("Loading three synthetic sample documents…"); } catch { toast("Couldn't load the samples", { tone: "bad" }); } };
  const deleteDoc = (name: string) => toast(`“${name}” deleted. Its file and text are being removed.`, { tone: "ok" });

  // global shortcuts
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!document.querySelector("dialog[open]")) setPalette((p) => !p); return; }
      const typing = (e.target as HTMLElement)?.closest("input,textarea,select,dialog,[role=dialog]"); if (typing) return;
      if (e.key === "/") { e.preventDefault(); setPane("chat"); composer.current?.focus(); }
      if (e.key === "Escape" && focus) { setFocus(null); setPane("chat"); }
    };
    window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h);
  }, [focus]);
  const cmds: Cmd[] = useMemo(() => [
    { id: "new", label: "New conversation", hint: "/", group: "Actions", run: newChat },
    { id: "up", label: "Upload documents", group: "Actions", run: () => document.getElementById("lib-upload")?.click() },
    { id: "manage", label: "Manage documents: search, select, delete", hint: "bulk", group: "Actions", run: () => setManage(true) },
    { id: "samples", label: "Load sample documents", hint: "3 synthetic files", group: "Actions", run: loadSamples },
    ...(docs.some((d) => d.display_name === "Master Services Agreement.pdf") ? [{ id: "rev", label: "Upload the revised sample contract (same name → v2)", group: "Actions" as const, run: async () => uploads.start([await sampleFile("Master Services Agreement (revised).pdf", "Master Services Agreement.pdf")]) }] : []),
    { id: "hostile", label: "Try the hidden-text test document", hint: "see how it's flagged", group: "Actions", run: async () => uploads.start([await sampleFile("Vendor Checklist (hidden text test).pdf")]) },
    { id: "theme", label: `Theme: ${theme} (switch)`, group: "Actions", run: cycle },
    { id: "acct", label: "Account, usage and privacy", group: "Actions", run: () => setSettings(true) },
    ...docs.map((d) => ({ id: "d" + d.id, label: d.display_name, hint: `v${d.version_no}`, group: "Documents" as const, run: () => setOpenDoc(d) })),
    ...convs.slice(0, 12).map((c) => ({ id: "c" + c.id, label: c.title, group: "Conversations" as const, run: () => openConv(c.id) })),
  ], [docs, convs, theme, cycle, newChat, openConv, uploads]);

  if (!email) return <div className="min-h-dvh grid place-items-center text-ink-3"><div className="text-center"><Wordmark live /><p className="mt-3 text-sm">Opening your workspace…</p></div></div>;
  // phone: one pane at a time. tablet (md): library-or-chat on the left, evidence always on the right. desktop: all three.
  const show = (p: Pane) => p === "evidence" ? (pane === "evidence" ? "" : "max-md:hidden") : p === "chat" ? (pane === "library" ? "max-lg:hidden" : pane === "evidence" ? "max-md:hidden" : "") : (pane === "library" ? "" : "max-lg:hidden");
  return (
    <div className="h-dvh flex flex-col relative z-[2]">
      <AnimatePresence>{waking && <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden bg-mark text-[#14201a] text-sm text-center"><div className="py-1.5 px-3">Waking the server up (free hosting sleeps when idle). This takes a few seconds…</div></motion.div>}</AnimatePresence>
      <header className="flex items-center gap-2 px-4 h-14 rule-b pane">
        <Wordmark />
        {dev && <span className="text-xs text-warn items-center gap-1.5 hidden md:flex ml-2 min-w-0" title={dev}><span className="dot dot-warn" /><span className="truncate">{dev}</span></span>}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button className="btn btn-sm max-sm:btn-icon" onClick={() => setPalette(true)} aria-label="Open command palette"><span className="max-lg:hidden text-ink-2 whitespace-nowrap">Search or run…</span><kbd className="font-sans text-xs text-ink-3 whitespace-nowrap max-sm:hidden">Ctrl K</kbd><span className="sm:hidden" aria-hidden>⌘</span></button>
          <button className="btn btn-ghost btn-sm max-sm:!hidden" onClick={cycle} aria-label={`Theme: ${theme}. Switch theme`}>{theme === "dark" ? "Lamplight" : theme === "light" ? "Daylight" : "Auto"}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setManage(true)}>Documents</button>
          <button className="btn btn-ghost btn-sm max-sm:!hidden" onClick={newChat}>New</button>
          <button className="btn btn-sm" onClick={() => setSettings(true)}>Account</button>
        </div>
      </header>
      <main id="main" className="flex-1 min-h-0 grid max-md:grid-cols-[minmax(0,1fr)] md:max-lg:grid-cols-[minmax(0,1fr)_minmax(340px,44%)] lg:grid-cols-[320px_minmax(0,1fr)_minmax(380px,460px)]">
        <section aria-label="Library" className={`pane rule-r min-h-0 ${show("library")}`}>
          <Library docs={docs} convs={convs} activeConv={conv} uploads={uploads.items} selected={selected} loading={loading} loadFailed={loadFailed} onReload={() => { setLoading(true); loadDocs(); loadConvs(); loadColls(); }} collections={collections} collection={collection} onCollection={setCollection} onCreateCollection={createCollection}
            onSelect={toggle} onOpenDoc={setOpenDoc} onFiles={(f) => uploads.start(f)} onCancelUpload={uploads.cancel} onDismissUpload={uploads.dismiss} onNewChat={newChat} onOpenConv={openConv} onDeleteConv={delConv} onSamples={loadSamples} onSearchHit={openSearchHit} onOpenName={openByName} /></section>
        <section aria-label="Conversation" className={`min-h-0 ${show("chat")}`}>
          <Chat testModel={dev?.startsWith("Development") ?? false} msgs={msgs} busy={busy} scopeLabel={scopeLabel} readyCount={ready.length} library={loading ? "loading" : loadFailed && !docs.length ? "failed" : docs.some((d) => d.status === "processing" || d.status === "uploading") ? "reading" : "ok"} focus={focus} suggestions={suggestions} composerRef={composer} onAsk={ask} onStop={() => abort.current?.abort()} onOpenCite={openCite} onFeedback={feedback} onRetry={() => ask(lastQ.current)} onSamples={loadSamples} /></section>
        <section aria-label="Evidence" className={`min-h-0 ${show("evidence")}`}>
          <Evidence f={focus} onClose={() => { setFocus(null); setPane("chat"); }} onOpenDoc={() => { const d = docs.find((x) => x.id === focus?.documentId); if (d) setOpenDoc(d); }} onPick={(c) => openCite(c, focus?.siblings ?? [])} /></section>
      </main>
      <nav className="lg:hidden grid grid-cols-3 md:grid-cols-2 rule-t pane" aria-label="Sections">
        {(["library", "chat", "evidence"] as Pane[]).map((p) => <button key={p} aria-current={pane === p} onClick={() => setPane(p)} className={`py-3 text-sm font-semibold ${p === "evidence" ? "md:hidden" : ""} ${pane === p ? "text-verdigris border-t-2 border-verdigris -mt-px" : p === "chat" && pane === "evidence" ? "text-ink-3 md:text-verdigris md:border-t-2 md:border-verdigris md:-mt-px" : "text-ink-3"}`}>{p === "library" ? "Library" : p === "chat" ? "Ask" : "Evidence"}</button>)}</nav>
      <DocDialog doc={openDoc} collections={collections} onClose={() => setOpenDoc(null)} onChanged={() => { loadDocs(); loadColls(); }} onDeleted={deleteDoc} onNewVersion={(d, f) => uploads.start([f], { documentId: d.id, generation: d.generation })} onViewPage={openDocPage} />
      <SettingsDialog open={settings} onClose={() => setSettings(false)} email={email} onSignOut={signOut} />
      {uploads.pending && <CollisionDialog name={uploads.pending.file.name} conflicts={uploads.pending.conflicts} onChoose={uploads.resolve} />}
      <ManageDialog open={manage} docs={docs} collections={collections} onClose={() => setManage(false)} onChanged={() => { loadDocs(); loadColls(); }} onAskOnly={(ids) => { setSelected(new Set(ids)); setPane("chat"); toast(`Questions will use only the ${ids.length} selected document${ids.length > 1 ? "s" : ""}`); }} onOpenDoc={(d) => { setManage(false); setOpenDoc(d); }} toast={toast} />
      <Palette open={palette} onClose={() => setPalette(false)} cmds={cmds} />
    </div>
  );
}
