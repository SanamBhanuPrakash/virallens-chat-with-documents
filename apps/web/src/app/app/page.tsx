"use client";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { streamChat } from "@/lib/sse";
import { loadPdf } from "@/lib/pdf";
import { useUploads } from "@/lib/useUploads";
import { useTheme } from "@/lib/theme";
import { ToastProvider, useToast } from "@/lib/toast";
import type { Cite, Conv, Doc, Focus, Msg } from "@/lib/types";
import { Chat, type Suggestion } from "@/components/Chat";
import { Sidebar, type View } from "@/components/Sidebar";
import type { Cmd } from "@/components/Palette";
import type { TurnActions } from "@/components/Turn";
import { Icon } from "@/components/icons";
import { useOnline } from "@/components/Offline";
import { clearDrafts, draftKey, draftOwner, moveDraft, readDraft, writeDraft } from "@/lib/drafts";
import { saveBlob } from "@/lib/download";
import { ALL, fromApiScope, inScope, scopeProblem, toApiScope, type Pick } from "@/lib/scope";
import { clearSummaries, type Point } from "@/lib/summaries";
import { pastedFiles } from "@/lib/paste";

/* Everything that is not the chat itself is fetched when first needed (and warmed up when the browser is idle). */
const load = {
  documents: () => import("@/components/views/DocumentsView"), uploads: () => import("@/components/views/UploadsView"), security: () => import("@/components/views/SecurityView"),
  source: () => import("@/components/SourcePanel"), why: () => import("@/components/WhyPanel"), dialogs: () => import("@/components/Dialogs"),
  palette: () => import("@/components/Palette"), shortcuts: () => import("@/components/Shortcuts"),
};
const DocumentsView = lazy(() => load.documents().then((m) => ({ default: m.DocumentsView })));
const UploadsView = lazy(() => load.uploads().then((m) => ({ default: m.UploadsView })));
const SecurityView = lazy(() => load.security().then((m) => ({ default: m.SecurityView })));
const SourcePanel = lazy(load.source);
const WhyPanel = lazy(load.why);
const DocDialog = lazy(() => load.dialogs().then((m) => ({ default: m.DocDialog })));
const CollisionDialog = lazy(() => load.dialogs().then((m) => ({ default: m.CollisionDialog })));
const RenameDialog = lazy(() => load.dialogs().then((m) => ({ default: m.RenameDialog })));
const Palette = lazy(load.palette);
const Shortcuts = lazy(load.shortcuts);

type Coll = { id: string; name: string };
type PanelState = { kind: "source"; focus: Focus } | { kind: "why"; msgId: string } | null;
const SAMPLES = ["Master Services Agreement.pdf", "Annual Report 2024.pdf", "Travel Policy.txt"];
async function sampleFile(src: string, as?: string) { const r = await fetch(`/samples/${encodeURIComponent(src)}`); if (!r.ok) throw new Error("sample missing"); return new File([await r.blob()], as ?? src); }
const VIEWS: View[] = ["chat", "documents", "uploads", "security"];
const TITLES: Record<View, string> = { chat: "Ask", documents: "Documents", uploads: "Uploads", security: "Security" };
const isReadyDoc = (d: Doc) => d.status === "ready" || d.status === "ready_with_warnings";
const toMsg = (m: any): Msg => ({ id: m.id, role: m.role, content: m.content, outcome: m.outcome, redacted: m.redacted, report: m.report ?? undefined, followups: m.followups ?? undefined, feedback: m.feedback ?? undefined,
  citations: (m.citations ?? []).map((c: any): Cite => ({ eid: c.eid, documentId: c.document_id, versionId: c.version_id, docName: c.doc_name, versionNo: c.version_no, pageStart: c.page_start, pageEnd: c.page_end, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight ?? undefined, isCurrent: c.is_current })) });

/** An object whose methods never change identity but always run the latest code: memoised children are not re-rendered by new closures. */
function useStable<T extends Record<string, (...a: any[]) => any>>(fns: T): T {
  const latest = useRef(fns); latest.current = fns;
  const [stable] = useState(() => Object.fromEntries(Object.keys(fns).map((k) => [k, (...a: any[]) => latest.current[k]!(...a)])) as T);
  return stable;
}
/** Runs once the lazy content beside it is on screen. */
function FocusOnMount({ id, when }: { id: string; when: React.RefObject<boolean> }) {
  useEffect(() => { if (!when.current) return; when.current = false; document.getElementById(id)?.focus({ preventScroll: true }); }, [id, when]);
  return null;
}
const ViewSkeleton = () => <div className="work" aria-label="Loading"><div className="work-head"><span className="sk" style={{ height: 36, width: 220 }} /></div><span className="sk" style={{ height: 52 }} />{[0, 1, 2].map((i) => <span key={i} className="sk" style={{ height: 76, borderRadius: 22, marginTop: 12 }} />)}</div>;
const ShellSkeleton = ({ children }: { children?: React.ReactNode }) => (
  <div className="app" aria-busy={!children}>
    <aside className="side" aria-hidden><div className="skeleton" style={{ padding: 20 }}><i style={{ width: "50%" }} /><i style={{ height: 52 }} /><i style={{ width: "70%" }} /><i style={{ width: "60%" }} /><i style={{ width: "65%" }} /></div></aside>
    <main className="main" id="main">{children ?? <div className="col"><div className="starter-skel"><span className="sk" style={{ height: 34, width: "62%" }} /><span className="sk" style={{ height: 14, width: "88%" }} /><span className="sk" style={{ height: 120, borderRadius: 26 }} /><span className="sr-only" role="status">Opening your workspace…</span></div></div>}</main>
  </div>
);

export default function Page() { return <ToastProvider><Suspense fallback={<ShellSkeleton />}><Workspace /></Suspense></ToastProvider>; }

function Workspace() {
  const router = useRouter(); const toast = useToast(); const { theme, cycle } = useTheme(); const online = useOnline();
  const param = useSearchParams().get("view") as View | null; const view: View = param && VIEWS.includes(param) ? param : "chat";
  const [email, setEmail] = useState<string | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]); const [loading, setLoading] = useState(true); const [loadFailed, setLoadFailed] = useState(false);
  const [convs, setConvs] = useState<Conv[] | null>(null); const [collections, setCollections] = useState<Coll[]>([]); const [collsLoaded, setCollsLoaded] = useState(false);
  const [pick, setPick] = useState<Pick>(ALL);   // what the composer's question is asked of; every new chat starts at All
  const [conv, setConv] = useState<string | null>(null); const [msgs, setMsgs] = useState<Msg[]>([]); const [loadingChat, setLoadingChat] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<PanelState>(null); const [navOpen, setNavOpen] = useState(false); const [menu, setMenu] = useState(false);
  const [openDoc, setOpenDoc] = useState<Doc | null>(null); const [dev, setDev] = useState<string | null>(null); const [palette, setPalette] = useState(false); const [renaming, setRenaming] = useState<Conv | null>(null);
  const [help, setHelp] = useState(false); const [retrying, setRetrying] = useState<Set<string>>(new Set()); const [unreachable, setUnreachable] = useState(false); const [waking, setWaking] = useState(false);
  const abort = useRef<AbortController | null>(null); const composer = useRef<HTMLTextAreaElement>(null); const picker = useRef<HTMLInputElement>(null);
  const convRef = useRef<string | null>(null); convRef.current = conv; const seq = useRef(0); const busyRef = useRef(false);
  const opener = useRef<HTMLElement | null>(null); const focusPanel = useRef(false); const focusTitle = useRef(false); const used = useRef({ dialogs: false, help: false }); const chord = useRef(0);
  const owner = email ? draftOwner(email) : ""; const leaving = useRef(false); const signedInHere = useRef(false);
  if (openDoc) used.current.dialogs = true; if (help) used.current.help = true;

  // A session can end at any time (expired, or signed out elsewhere). Any request that says so goes to sign-in, once, and says why.
  useEffect(() => {
    const ended = () => {
      if (leaving.current) return; leaving.current = true;
      let had = signedInHere.current; try { had ||= localStorage.getItem("vl-signed-in") === "1"; localStorage.removeItem("vl-signed-in"); } catch { /* private mode */ }   // the flag is shared by tabs, the ref is this one's
      router.replace(had ? "/?session=ended" : "/");   // someone who never signed in here has no session to have ended
    };
    const check = () => { if (document.visibilityState === "visible") api("GET", "auth/me").catch(() => {}); };   // coming back to an idle tab
    window.addEventListener("vl-unauthenticated", ended); document.addEventListener("visibilitychange", check);
    return () => { window.removeEventListener("vl-unauthenticated", ended); document.removeEventListener("visibilitychange", check); };
  }, [router]);
  const signInCheck = useCallback(() => {
    setUnreachable(false);
    api<{ user: { email: string } }>("GET", "auth/me").then((r) => { signedInHere.current = true; setEmail(r.user.email); try { localStorage.setItem("vl-signed-in", "1"); } catch { /* private mode */ } })
      .catch((e) => { if (!(e instanceof ApiError && e.status === 401)) setUnreachable(true); });
  }, []);

  // an unchanged library comes back as the same array (ETag, see lib/api.ts), so nothing re-renders
  const loadDocs = useCallback(async () => { try { const r = await api<{ documents: Doc[] }>("GET", "documents"); setDocs(r.documents); setLoadFailed(false); } catch (e) { if (!(e instanceof ApiError && e.status === 401)) setLoadFailed(true); } finally { setLoading(false); } }, []);
  const loadConvs = useCallback(() => api<{ conversations: Conv[] }>("GET", "conversations").then((r) => setConvs(r.conversations)).catch(() => setConvs((c) => c ?? [])), []);
  const loadColls = useCallback(() => api<{ collections: Coll[] }>("GET", "collections").then((r) => { setCollections(r.collections); setCollsLoaded(true); }).catch(() => {}), []);
  const reload = useCallback(async () => { await Promise.all([loadDocs(), loadColls()]); }, [loadDocs, loadColls]);
  // the open folder lives in the address; one that no longer exists shows everything, not an empty screen
  const folderParam = useSearchParams().get("folder") ?? "";
  const folder = view === "documents" && (folderParam === "unfiled" || collections.some((c) => c.id === folderParam)) ? folderParam : "";
  const openFolder = folder && folder !== "unfiled" ? folder : null;
  const folderRef = useRef<string | null>(null); folderRef.current = openFolder;

  const navigate = useCallback((v: View, inFolder = "") => {
    setNavOpen(false); setMenu(false);
    const url = v === "chat" ? "/app" : `/app?view=${v}${inFolder ? `&folder=${inFolder}` : ""}`;
    if (window.location.pathname + window.location.search === url) return;
    setPanel(null); focusTitle.current = v !== "chat" && new URLSearchParams(window.location.search).get("view") !== v;
    window.history.pushState(null, "", url);
  }, []);
  useEffect(() => { document.title = `${TITLES[view]} · ViralLens`; }, [view]);

  const uploads = useUploads(() => { reload(); toast("Uploaded. Reading it now.", { tone: "ok" }); }, () => navigate("uploads"),   // the choice about a duplicate must be on screen
    (name, message) => toast(`“${name}” was not uploaded. ${message}`, { tone: "bad", action: { label: "Show", run: () => navigate("uploads") } }));
  // files added while a folder is open go into it
  const upload = useCallback((files: File[]) => { uploads.start(files, folderRef.current ? { collectionId: folderRef.current } : undefined); }, [uploads.start]);
  useEffect(() => { signInCheck(); loadDocs(); loadConvs(); loadColls(); api<any>("GET", "usage").then((u) => setDev(u.ai?.llmMock ? "Test model" : u.ai?.embeddingsLocal ? "Keyword search only" : null)).catch(() => {}); }, [signInCheck, loadDocs, loadConvs, loadColls]);
  useEffect(() => { const h = (e: Event) => setWaking(!!(e as CustomEvent).detail); window.addEventListener("vl-waking", h); return () => window.removeEventListener("vl-waking", h); }, []);
  const processing = docs.filter((d) => d.status === "processing" || d.status === "uploading").length;
  useEffect(() => { if (!processing) return; const t = setInterval(() => { if (document.visibilityState === "visible") loadDocs(); }, 1500); return () => clearInterval(t); }, [processing > 0, loadDocs]);
  useEffect(() => {
    if (!email) return;
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 1200));
    idle(() => { load.source(); load.why(); load.dialogs(); load.documents(); load.uploads(); });
  }, [email]);

  const ready = useMemo(() => docs.filter(isReadyDoc), [docs]);
  useEffect(() => {
    if (pick.kind !== "folder" || !collsLoaded || collections.some((c) => c.id === pick.id)) return;
    setPick(ALL); toast("That folder was deleted. Questions now use all documents.");
  }, [pick, collections, collsLoaded, toast]);
  const suggestions = useMemo(() => {
    const seen = new Map<string, string>();   // identical documents suggest identical questions
    for (const d of inScope(pick, ready)) for (const q of (d.diagnostics?.suggestions as string[] | undefined) ?? []) if (!seen.has(q)) seen.set(q, d.display_name.replace(/\.\w+$/, ""));
    return [...seen].slice(0, 4).map(([q, doc]): Suggestion => ({ q, doc }));
  }, [ready, pick]);

  // A deleted document takes the answers that quoted it with it: do here at once what the server does in its purge.
  const had = useRef<string[]>([]);
  useEffect(() => {
    const now = new Set(docs.map((d) => d.id)); const gone = new Set(had.current.filter((id) => !now.has(id))); had.current = [...now];
    if (!gone.size) return;
    setMsgs((xs) => (xs.some((m) => m.citations.some((c) => gone.has(c.documentId))) ? xs.map((m) => (m.citations.some((c) => gone.has(c.documentId)) ? { ...m, redacted: true, content: "", citations: [], followups: [], report: null } : m)) : xs));
    setPanel((p) => (p?.kind === "source" && gone.has(p.focus.documentId) ? null : p));
  }, [docs]);

  const openConv = async (id: string) => {
    const my = ++seq.current; navigate("chat"); setPanel(null);
    if (id === conv) return;
    setConv(id); setMsgs([]); setLoadingChat(true); setPick(fromApiScope(convs?.find((c) => c.id === id)?.scope));
    try { const r = await api<{ messages: any[] }>("GET", `conversations/${id}`); if (seq.current === my) setMsgs(r.messages.map(toMsg)); }
    catch { if (seq.current === my) { setConv(null); toast("Couldn't open that conversation. Try again.", { tone: "bad" }); } }
    finally { if (seq.current === my) setLoadingChat(false); }
  };
  const newChat = () => { seq.current++; setLoadingChat(false); setConv(null); setMsgs([]); setPanel(null); setPick(ALL); navigate("chat"); setTimeout(() => composer.current?.focus(), 30); };
  const deleteConv = async (id: string) => {
    const removed = convs?.find((c) => c.id === id); setConvs((xs) => xs?.filter((c) => c.id !== id) ?? xs); if (conv === id) newChat();
    try { await api("DELETE", `conversations/${id}`); writeDraft(draftKey(owner, id), ""); toast("Conversation deleted"); }
    catch { if (removed) setConvs((xs) => [...(xs ?? []), removed].sort((a, b) => b.updated_at.localeCompare(a.updated_at))); toast("Couldn't delete the conversation. Try again.", { tone: "bad" }); }
    loadConvs();
  };
  const renameConv = async (id: string, title: string) => {
    const before = convs?.find((c) => c.id === id)?.title; const put = (t: string) => setConvs((xs) => xs?.map((c) => (c.id === id ? { ...c, title: t } : c)) ?? xs);
    put(title);
    try { put((await api<{ title: string }>("PATCH", `conversations/${id}`, { title })).title); toast("Conversation renamed", { tone: "ok" }); }
    catch { if (before !== undefined) put(before); toast("Couldn't rename the conversation. Try again.", { tone: "bad" }); }
  };
  const exportConv = async (id: string) => {
    try { const r = await api<{ filename: string; markdown: string }>("GET", `conversations/${id}/export`); saveBlob(new Blob([r.markdown], { type: "text/markdown;charset=utf-8" }), r.filename); toast(`Saved “${r.filename}”`, { tone: "ok" }); }
    catch { toast("Couldn't export the conversation. Try again.", { tone: "bad" }); }
  };

  const openPanel = (p: NonNullable<PanelState>) => { if (!panel) { opener.current = document.activeElement as HTMLElement | null; focusPanel.current = true; } setPanel(p); };
  const closePanel = () => {
    const sel = panel?.kind === "why" ? `[data-why="${panel.msgId}"]` : null; setPanel(null);
    requestAnimationFrame(() => (opener.current?.isConnected ? opener.current : sel ? document.querySelector<HTMLElement>(sel) : composer.current)?.focus({ preventScroll: true }));
  };
  const openCite = (c: Cite, m: Msg) => openPanel({ kind: "source", focus: { documentId: c.documentId, versionId: c.versionId, docName: c.docName, versionNo: c.versionNo, page: c.pageStart, pageEnd: c.pageEnd, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight, isCurrent: c.isCurrent, eid: c.eid, siblings: m.citations, msgId: m.id } });
  const versionNoOf = (d: any) => d.versions?.[0]?.version_no ?? d.version_no ?? 1;
  const openDocPage = (d: any, page: number) => openPanel({ kind: "source", focus: { documentId: d.id, versionId: d.current_version_id, docName: d.display_name, versionNo: versionNoOf(d), page, isCurrent: true } });
  const openPoint = (d: any, p: Point, versionId: string) => openPanel({ kind: "source", focus: { documentId: d.id, versionId, docName: d.display_name, versionNo: versionNoOf(d), page: p.pageStart, pageEnd: p.pageEnd, excerpt: p.excerpt, isCurrent: versionId === d.current_version_id, tab: "text", from: "summary" } });
  // a duplicate or a sidebar entry may name a document this tab has not listed yet
  // "Ask" from a library screen starts a new chat, so the narrowing never changes an older conversation
  const askAbout = (next: Pick) => { newChat(); setPick(next); };
  const onAskOnly = (ids: string[]) => askAbout({ kind: "files", ids });

  const ask = async (question: string, viaKeyboard = false) => {
    if (busyRef.current) return;
    const blocked = scopeProblem(pick, ready); if (blocked) { toast(blocked, { tone: "bad" }); return; }
    const scope = toApiScope(pick, ready);
    busyRef.current = true; setBusy(true); navigate("chat");
    if (viaKeyboard) composer.current?.focus();
    const uid = crypto.randomUUID(), aid = crypto.randomUUID(); const my = ++seq.current;
    const searched = inScope(pick, ready).map((d) => ({ id: d.id, name: d.display_name, pages: d.page_count }));
    const failed = (x?: Msg) => !!(x && (x.error || x.stopped) && x.question === question);
    setMsgs((m) => [...m.filter((x, i) => !(failed(x) || failed(m[i + 1]))),   // asking a failed question again replaces that turn
      { id: uid, role: "user", content: question, citations: [] }, { id: aid, role: "assistant", content: "", citations: [], draft: true, phase: "searching", question }]);
    const upd = (p: Partial<Msg>) => setMsgs((m) => m.map((x) => (x.id === aid ? { ...x, ...p } : x)));
    const ac = new AbortController(); abort.current = ac;
    let cid = conv, text = "", frame = 0, done = false;
    // the words arrive in bursts: paint at most once per frame
    const paint = () => { frame = 0; upd({ content: text }); }; const hold = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
    const finish = (p: Partial<Msg>) => { hold(); done = true; upd({ draft: false, ...p }); };
    const counted = (report: Msg["report"]) => (report?.documentsSearched === searched.length ? searched : undefined);
    try {
      if (!cid) { const c = await api<Conv>("POST", "conversations", { scope }); cid = c.id; moveDraft(draftKey(owner, null), draftKey(owner, cid)); if (seq.current === my) setConv(cid); }
      const { ticket } = await api<{ ticket: string }>("POST", `conversations/${cid}/ticket`);
      await streamChat(ticket, { conversationId: cid, question, scope }, ({ event, data }: any) => {
        if (event === "status") upd({ phase: data.phase });
        else if (event === "reset") { hold(); text = ""; upd({ content: "" }); }
        else if (event === "delta") { text += data.text; frame ||= requestAnimationFrame(paint); }
        else if (event === "citations_verified") finish({ id: data.messageId, justVerified: true, content: data.text, outcome: data.outcome, citations: data.citations.map((c: Cite) => ({ ...c, isCurrent: true })), report: data.report, followups: data.followups, searched: counted(data.report) });
        else if (event === "abstained") finish({ id: data.messageId, content: data.text, outcome: "insufficient", report: data.report, followups: data.followups, searched: counted(data.report) });
        else if (event === "revoked") finish({ id: data.messageId, content: data.text, outcome: "revoked", citations: [], report: data.report });
        else if (event === "error") finish({ content: "", error: data.message });
      }, ac.signal);
      if (!done) finish({ content: "", error: "The connection closed before the answer was checked." });
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 401) writeDraft(draftKey(owner, cid), [question, readDraft(draftKey(owner, cid))].filter(Boolean).join("\n"));   // signed out mid-question: keep it (and anything typed since)
      if (e?.name === "AbortError") finish({ content: "", stopped: true }); else finish({ content: "", error: e?.message ?? "Something went wrong." });
    } finally { hold(); busyRef.current = false; setBusy(false); abort.current = null; loadConvs(); }
  };

  const feedback = async (m: Msg, r: 1 | -1) => {
    const put = (f: Msg["feedback"]) => setMsgs((xs) => xs.map((x) => (x.id === m.id ? { ...x, feedback: f } : x)));
    put(r);
    try { await api("POST", `messages/${m.id}/feedback`, { rating: r }); } catch { put(m.feedback); toast("Couldn't save your feedback. Try again.", { tone: "bad" }); }
  };
  const signOut = async () => { leaving.current = true; clearDrafts(); clearSummaries(); try { localStorage.removeItem("vl-signed-in"); } catch { /* private mode */ } await api("POST", "auth/logout").catch(() => {}); router.replace("/"); };
  const retryDoc = async (d: Doc) => {
    if (retrying.has(d.id)) return false;
    setRetrying((s) => new Set(s).add(d.id));
    try {
      await api("POST", `documents/${d.id}/retry`);
      setDocs((xs) => xs.map((x) => (x.id === d.id ? { ...x, status: "processing" as const, error_code: null, error_message: null, progress: null, diagnostics: { ...x.diagnostics, progress: undefined } } : x)));
      toast(`Reading “${d.display_name}” again`, { tone: "ok" }); loadDocs(); return true;
    } catch (e) { toast(e instanceof ApiError ? e.message : "Couldn't retry. Try again.", { tone: "bad" }); loadDocs(); return false; }
    finally { setRetrying((s) => { const n = new Set(s); n.delete(d.id); return n; }); }
  };
  const loadSamples = async () => { try { uploads.start(await Promise.all(SAMPLES.map((n) => sampleFile(n)))); toast("Loading three synthetic sample documents…"); } catch { toast("Couldn't load the samples", { tone: "bad" }); } };
  const pickFiles = () => picker.current?.click();
  const retryMsg = (m: Msg) => { const i = msgs.findIndex((x) => x.id === m.id); const q = m.question ?? msgs[i - 1]?.content; if (q) ask(q); };

  const actions: TurnActions = useStable<TurnActions>({
    cite: openCite, why: (m: Msg) => (panel?.kind === "why" && panel.msgId === m.id ? closePanel() : openPanel({ kind: "why", msgId: m.id })), feedback, retry: retryMsg, ask,
    prefetchCite: (c: Cite) => { load.source(); if (/\.pdf$/i.test(c.docName)) loadPdf(c.documentId, c.versionId).catch(() => {}); }, go: navigate,
  });
  const side = useStable({
    onNewChat: newChat, onView: navigate, onPrefetch: (v: View) => { if (v !== "chat") load[v](); }, onOpenConv: openConv, onRename: renameConv, onExport: exportConv, onDelete: deleteConv,
    onOpenDoc: (d: Doc) => { setNavOpen(false); setOpenDoc(d); }, onOpenFolder: (id: string) => navigate("documents", id), onSignOut: signOut, onClose: () => setNavOpen(false),
  });

  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) { wasOffline.current = true; return; }
    if (wasOffline.current) { wasOffline.current = false; if (!email) signInCheck(); loadDocs(); loadConvs(); loadColls(); toast("Back online", { tone: "ok" }); }
  }, [online, email, signInCheck, loadDocs, loadConvs, loadColls, toast]);
  // a file or picture pasted or dropped anywhere is an upload; pasted text is left to whatever has focus
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = pastedFiles(e.clipboardData); if (!files.length || e.defaultPrevented) return;
      e.preventDefault(); upload(files);
      toast(files.length === 1 ? `Pasted “${files[0]!.name}”. Uploading it.` : `Pasted ${files.length} files. Uploading them.`, { action: { label: "Show", run: () => navigate("uploads") } });
    };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const over = (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); document.body.classList.add("dragging"); };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) document.body.classList.remove("dragging"); };
    const clear = () => document.body.classList.remove("dragging");
    const drop = (e: DragEvent) => { if (!hasFiles(e) || e.defaultPrevented) return; e.preventDefault(); const files = [...e.dataTransfer!.files]; if (files.length) upload(files); };
    document.addEventListener("paste", paste); window.addEventListener("dragover", over); window.addEventListener("dragleave", leave); window.addEventListener("drop", drop); window.addEventListener("drop", clear, true);
    return () => { document.removeEventListener("paste", paste); window.removeEventListener("dragover", over); window.removeEventListener("dragleave", leave); window.removeEventListener("drop", drop); window.removeEventListener("drop", clear, true); clear(); };
  }, [upload, toast, navigate]);

  // global shortcuts
  const keys = useStable({
    onKey: (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); if (!document.querySelector("dialog[open]")) setPalette((p) => !p); return; }
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") { if (navOpen) setNavOpen(false); else if (menu) setMenu(false); else if (panel) closePanel(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey || (e.target as HTMLElement)?.closest?.("input,textarea,select,[role=dialog],[contenteditable=true]")) return;
      const k = e.key.toLowerCase();
      if (e.key === "/") { e.preventDefault(); navigate("chat"); setTimeout(() => composer.current?.focus(), 0); return; }
      if (e.key === "?") { e.preventDefault(); setHelp(true); return; }
      try { if (localStorage.getItem("vl-single-keys") === "off") return; } catch { /* private mode */ }
      if (chord.current && Date.now() - chord.current < 1200) { chord.current = 0; const to = ({ c: "chat", d: "documents", u: "uploads", s: "security" } as const)[k as "c"]; if (to) { e.preventDefault(); navigate(to); return; } }
      if (k === "g") { chord.current = Date.now(); return; }
      if (k === "n") { e.preventDefault(); newChat(); }
      else if (k === "u") { e.preventDefault(); pickFiles(); }
      else if (view === "chat" && (k === "w" || /^[1-9]$/.test(k))) {
        const m = [...msgs].reverse().find((x) => x.role === "assistant" && !x.draft && (k === "w" ? x.report : x.citations.length)); if (!m) return;
        if (k === "w") actions.why(m); else { const c = m.citations.find((x) => x.eid === `E${k}`); if (c) openCite(c, m); }   // k is the number printed on the tile
      }
    },
  });
  useEffect(() => { window.addEventListener("keydown", keys.onKey); return () => window.removeEventListener("keydown", keys.onKey); }, [keys]);
  useEffect(() => { const m = window.matchMedia("(min-width: 900px)"); const h = () => m.matches && setNavOpen(false); m.addEventListener("change", h); return () => m.removeEventListener("change", h); }, []);
  useEffect(() => { if (navOpen) document.querySelector<HTMLElement>(".side-close")?.focus(); }, [navOpen]);
  useEffect(() => { if (!menu) return; const h = (e: Event) => { if (!(e.target as HTMLElement).closest(".menu-wrap")) setMenu(false); }; document.addEventListener("pointerdown", h); return () => document.removeEventListener("pointerdown", h); }, [menu]);
  // on a phone the panel covers the page: nothing behind it should be reachable
  const [phone, setPhone] = useState(false);
  useEffect(() => { const m = window.matchMedia("(max-width: 560px)"); const h = () => setPhone(m.matches); h(); m.addEventListener("change", h); return () => m.removeEventListener("change", h); }, []);

  const whyMsg = panel?.kind === "why" ? msgs.find((m) => m.id === panel.msgId) : undefined;
  useEffect(() => { if (panel?.kind === "why" && (!whyMsg || whyMsg.redacted)) setPanel(null); }, [panel, whyMsg]);
  const current = convs?.find((c) => c.id === conv);

  const cmds: Cmd[] = !palette ? [] : [
    { id: "new", label: "New conversation", hint: "N", group: "Actions", run: newChat },
    { id: "up", label: "Upload documents", hint: "U", group: "Actions", run: pickFiles },
    { id: "manage", label: "Manage documents: search, select, delete", hint: "bulk", group: "Actions", run: () => navigate("documents") },
    { id: "uploads", label: "Upload progress", group: "Actions", run: () => navigate("uploads") },
    { id: "samples", label: "Load sample documents", hint: "3 synthetic files", group: "Actions", run: loadSamples },
    ...(docs.some((d) => d.display_name === "Master Services Agreement.pdf") ? [{ id: "rev", label: "Upload the revised sample contract (same name → v2)", group: "Actions" as const, run: async () => uploads.start([await sampleFile("Master Services Agreement (revised).pdf", "Master Services Agreement.pdf")]) }] : []),
    { id: "hostile", label: "Try the hidden-text test document", hint: "see how it's flagged", group: "Actions", run: async () => uploads.start([await sampleFile("Vendor Checklist (hidden text test).pdf")]) },
    ...(conv ? [{ id: "export", label: "Export this conversation", hint: "Markdown", group: "Actions" as const, run: () => exportConv(conv) }] : []),
    { id: "keys", label: "Keyboard shortcuts", hint: "?", group: "Actions", run: () => setHelp(true) },
    { id: "theme", label: `Theme: ${theme} (switch)`, group: "Actions", run: cycle },
    { id: "acct", label: "Account, usage and privacy", group: "Actions", run: () => navigate("security") },
    ...docs.map((d) => ({ id: "d" + d.id, label: d.display_name, hint: `v${d.version_no}`, group: "Documents" as const, run: () => setOpenDoc(d) })),
    ...(convs ?? []).slice(0, 12).map((c) => ({ id: "c" + c.id, label: c.title, group: "Conversations" as const, run: () => openConv(c.id) })),
  ];

  if (!email) return (
    <ShellSkeleton>{unreachable || !online ? <div className="center-note"><p role="alert">{online ? "Couldn't reach the server." : "You’re offline."}</p><button type="button" className="btn btn-sm" onClick={() => { signInCheck(); loadDocs(); loadConvs(); loadColls(); }}>Try again</button></div> : undefined}</ShellSkeleton>
  );
  const liveDoc = openDoc ? docs.find((d) => d.id === openDoc.id) ?? openDoc : null;   // so the dialog follows a retry or a new version
  const active = uploads.items.filter((u) => u.phase === "hashing" || u.phase === "uploading" || u.phase === "verifying" || u.phase === "waiting");
  const tray = active.length === 1 ? `Uploading ${active[0]!.name}${active[0]!.phase === "uploading" ? ` · ${Math.round(active[0]!.progress * 100)}%` : ""}` : active.length ? `Uploading ${active.length} files` : uploads.items.some((u) => u.phase === "error") ? "An upload failed" : null;
  const covered = navOpen || (!!panel && phone);
  const empty = !loading && !docs.length && !msgs.length;
  const title = view !== "chat" ? "" : current?.title ?? (msgs[0]?.content || (empty ? "New workspace" : "New chat"));
  const chatTitleIsHeading = view === "chat" && !empty;
  return (
    <div className={`app ${panel ? "has-panel" : ""} ${navOpen ? "nav-open" : ""}`} data-panel={panel?.kind}>
      <Sidebar view={view} folders={collections} activeFolder={folder} convs={convs} activeConv={conv} docs={docs} loading={loading} uploading={active.length + processing} email={email} {...side} />
      <button type="button" className="scrim" aria-label="Close menu" tabIndex={-1} onClick={() => setNavOpen(false)} />
      <main className="main" id="main" inert={covered || undefined}>
        <header className="top">
          <button type="button" className="icon-btn menu-btn" aria-label="Open menu" aria-controls="side" aria-expanded={navOpen} onClick={() => setNavOpen(true)}><Icon name="menu" size={20} /></button>
          {chatTitleIsHeading ? <h1 className="top-title" id="page-title" tabIndex={-1}>{title}</h1> : <p className="top-title">{title}</p>}
          {dev && <span className="badge badge-busy hide-s" title={dev === "Test model" ? "Development mode: built-in test model, no real AI provider" : "Semantic embeddings are off on this server (answers still use the real model)"}>{dev}</span>}
          {view === "chat" && current && <div className="menu-wrap">
            <button type="button" className="icon-btn" aria-label="Conversation options" title="Conversation options" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu((m) => !m)}><Icon name="more" size={20} /></button>
            {menu && <div className="menu">
              <button type="button" onClick={() => { setMenu(false); setRenaming(current); }}><Icon name="edit" size={16} /> Rename conversation</button>
              <button type="button" onClick={() => { setMenu(false); exportConv(current.id); }}><Icon name="download" size={16} /> Export as Markdown</button>
              <button type="button" className="is-danger" onClick={() => { setMenu(false); deleteConv(current.id); }}><Icon name="trash" size={16} /> Delete conversation</button>
            </div>}
          </div>}
          <button type="button" className="icon-btn hide-xs" aria-label="Search or run a command (Ctrl K)" title="Search or run… (Ctrl K)" onClick={() => setPalette(true)} onPointerEnter={() => load.palette()}><Icon name="search" size={19} /></button>
          <button type="button" className="icon-btn hide-s" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setHelp(true)}><Icon name="keyboard" size={19} /></button>
          <button type="button" className="icon-btn" aria-label={`Theme: ${theme}. Switch theme`} title={`Theme: ${theme}`} onClick={cycle}><span className="only-light"><Icon name="moon" /></span><span className="only-dark"><Icon name="sun" /></span></button>
          <button type="button" className="icon-btn" aria-label="New chat" title="New chat" onClick={newChat}><Icon name="plus" size={20} /></button>
        </header>
        {!online && <div className="banner" role="alert"><Icon name="offline" /><div><strong>You’re offline</strong>What you type is kept; asking and uploading need a connection.</div></div>}
        {waking && online && <div className="banner" role="status"><Icon name="info" /><div><strong>Waking the server up</strong>Free hosting sleeps when idle. This takes a few seconds.</div></div>}
        {view === "chat" ? (
          <Chat msgs={msgs} loadingChat={loadingChat} busy={busy} offline={!online} testModel={dev === "Test model"} draftKey={draftKey(owner, conv)} composerRef={composer} docs={docs}
            library={loading ? "loading" : loadFailed && !docs.length ? "failed" : processing ? "reading" : "ok"}
            scope={{ ready, reading: processing, folders: collections, pick, onPick: setPick }} suggestions={suggestions}
            openCite={panel?.kind === "source" ? panel.focus : null} whyFor={panel?.kind === "why" ? panel.msgId : null} actions={actions} uploading={tray}
            onStop={() => abort.current?.abort()} onSamples={loadSamples} onPickFiles={pickFiles} onReload={() => { setLoading(true); loadDocs(); loadConvs(); loadColls(); }} />
        ) : (
          <Suspense key={view} fallback={<ViewSkeleton />}>
            {view === "documents" && <DocumentsView docs={docs} collections={collections} loading={loading} folder={folder} onFolder={(f) => navigate("documents", f)} onAskFolder={(id) => askAbout({ kind: "folder", id })} onAsk={onAskOnly} onOpenDoc={setOpenDoc} onOpenPage={openDocPage} onOpenPoint={openPoint} onChanged={reload}
              onUpload={(f) => upload([...f])} onNewVersion={(d, f) => uploads.start([f], { documentId: d.id, generation: d.generation })} />}
            {view === "uploads" && <UploadsView uploads={uploads} folders={collections} docs={docs} onOpenDoc={setOpenDoc} onAsk={onAskOnly} onChanged={reload} />}
            {view === "security" && <SecurityView email={email} onSignedOut={signOut} onShortcuts={() => setHelp(true)} />}
            <FocusOnMount id="page-title" when={focusTitle} />
          </Suspense>
        )}
      </main>
      {panel && (
        <aside className="panel" aria-label={panel.kind === "source" ? "Source page" : "Why this answer"}>
          <Suspense fallback={<div className="skeleton" style={{ padding: 22 }} aria-label="Loading"><i style={{ width: "55%" }} /><i style={{ width: "35%" }} /><i style={{ height: 320, borderRadius: 20 }} /></div>}>
            {panel.kind === "source" ? <SourcePanel f={panel.focus} onClose={closePanel} onOpenDoc={() => { const d = docs.find((x) => x.id === panel.focus.documentId); if (d) setOpenDoc(d); }}
              onPick={(c) => { const f = panel.focus; setPanel({ kind: "source", focus: { documentId: c.documentId, versionId: c.versionId, docName: c.docName, versionNo: c.versionNo, page: c.pageStart, pageEnd: c.pageEnd, excerpt: c.excerpt, bbox: c.bbox, highlight: c.highlight, isCurrent: c.isCurrent, eid: c.eid, siblings: f.siblings, msgId: f.msgId } }); }} />
              : whyMsg && <WhyPanel m={whyMsg} question={msgs[msgs.indexOf(whyMsg) - 1]?.content} onClose={closePanel} onCite={(c) => openCite(c, whyMsg)} />}
            <FocusOnMount id="panel-close" when={focusPanel} />
          </Suspense>
        </aside>
      )}
      <input id="lib-upload" ref={picker} type="file" multiple hidden aria-label="Choose files to upload" onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ""; }} />
      <div className="veil" aria-hidden="true"><div><strong>Drop to upload</strong><p>{openFolder ? `Release anywhere to add to “${collections.find((c) => c.id === openFolder)?.name}”.` : "Release anywhere. Files go straight to private storage."}</p></div></div>
      <Suspense fallback={null}>
        {used.current.dialogs && <DocDialog doc={liveDoc} retrying={!!liveDoc && retrying.has(liveDoc.id)} onRetry={retryDoc} collections={collections} onClose={() => setOpenDoc(null)} onChanged={reload}
          onDeleted={(name) => toast(`“${name}” deleted. Its file and text are being removed.`, { tone: "ok" })} onNewVersion={(d, f) => uploads.start([f], { documentId: d.id, generation: d.generation })} onViewPage={openDocPage} onViewPoint={openPoint} />}
        {uploads.pending && <CollisionDialog key={uploads.pending.id} name={uploads.pending.file.name} conflicts={uploads.pending.conflicts} onChoose={uploads.resolve} />}
        {renaming && <RenameDialog title={renaming.title} onClose={() => setRenaming(null)} onSave={(t) => { renameConv(renaming.id, t); setRenaming(null); }} />}
        {palette && <Palette onClose={() => setPalette(false)} cmds={cmds} />}
        {used.current.help && <Shortcuts open={help} onClose={() => setHelp(false)} />}
      </Suspense>
    </div>
  );
}
