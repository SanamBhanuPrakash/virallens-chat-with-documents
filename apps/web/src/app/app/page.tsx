"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { streamChat } from "@/lib/sse";
import { useUploads } from "@/lib/useUploads";
import type { Cite, Conv, Doc, Focus, Msg } from "@/lib/types";
import { Library } from "@/components/Library";
import { Chat } from "@/components/Chat";
import { Evidence } from "@/components/Evidence";
import { CollisionDialog, DocDialog, SettingsDialog } from "@/components/Dialogs";

type Pane = "library" | "chat" | "evidence";
export default function Workspace() {
  const router = useRouter();
  const [email, setEmail] = useState<string | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]); const [loading, setLoading] = useState(true);
  const [convs, setConvs] = useState<Conv[]>([]); const [collections, setCollections] = useState<{ id: string; name: string }[]>([]);
  const [conv, setConv] = useState<string | null>(null); const [msgs, setMsgs] = useState<Msg[]>([]);
  const [busy, setBusy] = useState(false); const [selected, setSelected] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<Focus | null>(null); const [pane, setPane] = useState<Pane>("chat");
  const [openDoc, setOpenDoc] = useState<Doc | null>(null); const [settings, setSettings] = useState(false); const [dev, setDev] = useState(false);
  const abort = useRef<AbortController | null>(null); const lastQ = useRef("");

  const loadDocs = useCallback(async () => { try { const r = await api<{ documents: Doc[] }>("GET", "documents"); setDocs(r.documents); } catch (e) { if (e instanceof ApiError && e.status === 401) router.replace("/"); } finally { setLoading(false); } }, [router]);
  const loadConvs = useCallback(() => api<{ conversations: Conv[] }>("GET", "conversations").then((r) => setConvs(r.conversations)).catch(() => {}), []);
  const uploads = useUploads(loadDocs);
  useEffect(() => { api<{ user: { email: string } }>("GET", "auth/me").then((r) => setEmail(r.user.email)).catch(() => router.replace("/")); loadDocs(); loadConvs(); api<{ collections: any[] }>("GET", "collections").then((r) => setCollections(r.collections)).catch(() => {}); api<any>("GET", "usage").then((u) => setDev(!!u.ai?.devMode)).catch(() => {}); }, [loadDocs, loadConvs, router]);
  useEffect(() => { if (!docs.some((d) => d.status === "processing" || d.status === "uploading")) return; const t = setInterval(loadDocs, 2000); return () => clearInterval(t); }, [docs, loadDocs]);

  const ready = useMemo(() => docs.filter((d) => d.status === "ready" || d.status === "ready_with_warnings"), [docs]);
  const scope = useMemo(() => (selected.size ? { type: "documents" as const, ids: [...selected].filter((id) => ready.some((d) => d.id === id)) } : { type: "all" as const }), [selected, ready]);
  const scopeLabel = scope.type === "all" ? `all ${ready.length} ready document${ready.length === 1 ? "" : "s"}` : `${scope.ids.length} selected document${scope.ids.length === 1 ? "" : "s"}`;

  const openConv = useCallback(async (id: string) => {
    setConv(id); setPane("chat"); setFocus(null);
    try {
      const r = await api<{ messages: any[] }>("GET", `conversations/${id}`);
      setMsgs(r.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, outcome: m.outcome, redacted: m.redacted, citations: (m.citations ?? []).map((c: any): Cite => ({ eid: c.eid, documentId: c.document_id, versionId: c.version_id, docName: c.doc_name, versionNo: c.version_no, pageStart: c.page_start, pageEnd: c.page_end, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight ?? undefined, isCurrent: c.is_current })) })));
    } catch { setMsgs([]); }
  }, []);
  const newChat = () => { setConv(null); setMsgs([]); setFocus(null); setPane("chat"); };
  const delConv = async (id: string) => { await api("DELETE", `conversations/${id}`); if (conv === id) newChat(); loadConvs(); };

  const openCite = (c: Cite, siblings: Cite[] = []) => { setFocus({ documentId: c.documentId, versionId: c.versionId, docName: c.docName, versionNo: c.versionNo, page: c.pageStart, pageEnd: c.pageEnd, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight, isCurrent: c.isCurrent, eid: c.eid, siblings }); setPane("evidence"); };
  const openDocPage = (d: any, page: number) => { setFocus({ documentId: d.id, versionId: d.current_version_id, docName: d.display_name, versionNo: d.versions?.[0]?.version_no ?? d.version_no ?? 1, page, isCurrent: true }); setPane("evidence"); };

  const ask = useCallback(async (question: string) => {
    lastQ.current = question; setBusy(true);
    const uid = crypto.randomUUID(), aid = crypto.randomUUID();
    setMsgs((m) => [...m.filter((x) => !x.error), { id: uid, role: "user", content: question, citations: [] }, { id: aid, role: "assistant", content: "", citations: [], draft: true, phase: "searching" }]);
    const upd = (p: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, ...p } : x)));
    const ac = new AbortController(); abort.current = ac;
    try {
      let cid = conv;
      if (!cid) { const c = await api<Conv>("POST", "conversations", { scope }); cid = c.id; setConv(cid); }
      const { ticket } = await api<{ ticket: string }>("POST", `conversations/${cid}/ticket`);
      let text = "";
      await streamChat(ticket, { conversationId: cid, question, scope }, ({ event, data }: any) => {
        if (event === "status") upd({ phase: data.phase });
        else if (event === "delta") { text += data.text; upd({ content: text }); }
        else if (event === "citations_verified") upd({ id: data.messageId, draft: false, content: data.text, outcome: data.outcome, citations: data.citations.map((c: Cite) => ({ ...c, isCurrent: true })) });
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
  if (!email) return <div className="min-h-dvh grid place-items-center text-ink-3">Loading your workspace…</div>;

  const show = (p: Pane) => (pane === p ? "" : "max-lg:hidden");
  return (
    <div className="h-dvh flex flex-col">
      <header className="flex items-center gap-3 px-4 h-12 rule-b pane">
        <span className="font-display text-lg font-semibold tracking-tight">ViralLens</span>
        {dev && <span className="text-xs text-warn flex items-center gap-1.5 max-sm:hidden"><span className="dot dot-warn" />Development mode: test model, no real AI provider</span>}
        <div className="ml-auto flex items-center gap-1"><button className="btn btn-ghost btn-sm" onClick={newChat}>New conversation</button><button className="btn btn-ghost btn-sm" onClick={() => setSettings(true)}>Account</button></div>
      </header>
      <main className="flex-1 min-h-0 grid max-lg:grid-cols-[minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)_minmax(360px,440px)]">
        <section aria-label="Library" className={`pane rule-r min-h-0 ${show("library")}`}>
          <Library docs={docs} convs={convs} activeConv={conv} uploads={uploads.items} selected={selected} loading={loading}
            onSelect={toggle} onOpenDoc={setOpenDoc} onFiles={(f) => uploads.start(f)} onCancelUpload={uploads.cancel} onDismissUpload={uploads.dismiss}
            onNewChat={newChat} onOpenConv={openConv} onDeleteConv={delConv} /></section>
        <section aria-label="Conversation" className={`min-h-0 ${show("chat")}`}>
          <Chat msgs={msgs} busy={busy} scopeLabel={scopeLabel} readyCount={ready.length} focus={focus} hasConv={!!conv} onAsk={ask} onStop={() => abort.current?.abort()} onOpenCite={openCite} onFeedback={feedback} onRetry={() => ask(lastQ.current)} /></section>
        <section aria-label="Evidence" className={`pane rule-l min-h-0 ${show("evidence")}`}>
          <Evidence f={focus} onClose={() => { setFocus(null); setPane("chat"); }} onOpenDoc={() => { const d = docs.find((x) => x.id === focus?.documentId); if (d) setOpenDoc(d); }} onPick={(c) => openCite(c, focus?.siblings ?? [])} /></section>
      </main>
      <nav className="lg:hidden grid grid-cols-3 rule-t pane" aria-label="Sections">
        {(["library", "chat", "evidence"] as Pane[]).map((p) => <button key={p} aria-current={pane === p} onClick={() => setPane(p)} className={`py-3 text-sm font-medium ${pane === p ? "text-verdigris border-t-2 border-verdigris -mt-px" : "text-ink-3"}`}>{p === "library" ? "Library" : p === "chat" ? "Ask" : "Evidence"}</button>)}</nav>
      <DocDialog doc={openDoc} collections={collections} onClose={() => setOpenDoc(null)} onChanged={() => { loadDocs(); }} onNewVersion={(d, f) => uploads.start([f], { documentId: d.id, generation: d.generation })} onViewPage={openDocPage} />
      <SettingsDialog open={settings} onClose={() => setSettings(false)} email={email} onSignOut={signOut} />
      {uploads.pending && <CollisionDialog name={uploads.pending.file.name} conflicts={uploads.pending.conflicts} onChoose={uploads.resolve} />}
    </div>
  );
}
