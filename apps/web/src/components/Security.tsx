"use client";
import { useEffect, useState } from "react";
import { api, ApiError, timeAgo } from "@/lib/api";
import { PasswordField } from "./PasswordField";

type Sec = { twoFactor: { enabled: boolean; recoveryCodesLeft: number; available: boolean }; encryptionAtRest: boolean; sessions: { id: string }[]; currentSession: string };
const LABEL: Record<string, string> = {
  "auth.password_changed": "Password changed", "auth.2fa_enabled": "Two-factor turned on", "auth.2fa_disabled": "Two-factor turned off", "auth.sessions_revoked": "Signed out other devices",
  "document.deleted": "Document deleted", "document.purged": "Document and its files erased", "account.exported": "Data exported",
};
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

function Row({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  return <div className="py-3 flex flex-wrap items-start gap-3 justify-between"><div className="min-w-0 max-w-[44ch]"><div className="font-medium">{title}</div>{hint && <div className="text-ink-2 text-[13px] mt-0.5">{hint}</div>}</div><div className="shrink-0">{children}</div></div>;
}

/** Security & privacy controls: encryption status, two-factor, password, devices, activity, export, erasure. */
export function SecurityPanel({ onSignedOut }: { onSignedOut: () => void }) {
  const [s, setS] = useState<Sec | null>(null); const [view, setView] = useState<"" | "2fa" | "off" | "pw" | "activity" | "delete">("");
  const [note, setNote] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const load = () => { setLoadFailed(false); return api<Sec>("GET", "account/security").then(setS).catch(() => setLoadFailed(true)); };
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<void>) => { setErr(null); setNote(null); setBusy(true); try { await fn(); } catch (e) { setErr(msg(e)); } finally { setBusy(false); } };

  // two-factor setup
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [code, setCode] = useState(""); const [codes, setCodes] = useState<string[] | null>(null);
  const begin = () => run(async () => {
    const r = await api<{ secret: string; otpauth: string }>("POST", "account/2fa/begin");
    const QR = (await import("qrcode")).default; setSetup({ secret: r.secret, qr: await QR.toDataURL(r.otpauth, { margin: 1, width: 168 }) }); setView("2fa"); setCode("");
  });
  const confirm = () => run(async () => { const r = await api<{ recoveryCodes: string[] }>("POST", "account/2fa/confirm", { code }); setCodes(r.recoveryCodes); setSetup(null); setCode(""); load(); });
  // password
  const [cur, setCur] = useState(""); const [next, setNext] = useState("");
  const changePw = () => run(async () => { await api("POST", "account/password", { current: cur, next }); setCur(""); setNext(""); setView(""); setNote("Password changed. Your other devices were signed out."); load(); });
  // disable 2FA / delete account
  const [pw, setPw] = useState(""); const [c2, setC2] = useState(""); const [word, setWord] = useState("");
  const disable = () => run(async () => { await api("POST", "account/2fa/disable", { password: pw, code: c2 }); setPw(""); setC2(""); setView(""); setNote("Two-factor is off."); load(); });
  const del = () => run(async () => { await api("POST", "account/delete", { password: pw, code: c2 || undefined, confirm: word }); onSignedOut(); });
  // activity
  const [events, setEvents] = useState<{ id: number; kind: string; meta: Record<string, unknown>; created_at: string }[] | null>(null);
  const openActivity = () => { setView(view === "activity" ? "" : "activity"); if (!events) api<{ events: typeof events }>("GET", "account/activity").then((r) => setEvents(r.events)).catch(() => setEvents([])); };
  const exportData = () => run(async () => {
    const d = await api("GET", "account/export"); const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }));
    const a = document.createElement("a"); a.href = url; a.download = "virallens-export.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 2000); setNote("Export downloaded.");
  });
  const others = (s?.sessions.length ?? 1) - 1;

  return <section aria-labelledby="sec-h"><h3 id="sec-h" className="font-semibold text-base">Security</h3>
    {loadFailed && <p role="alert" className="text-danger mt-1">Security status didn't load. <button className="underline" onClick={load}>Try again</button></p>}
    <div className="divide-y divide-rule border-y border-rule mt-1">
      <Row title="Files are encrypted at rest" hint={!s ? (loadFailed ? "Not known right now." : "Checking with the server…") : s.encryptionAtRest ? "Each file is sealed with its own key (AES-256-GCM). Deleting a document destroys that key, so even a stray copy of the file is unreadable." : "This server has no master key configured, so files are stored without application-level encryption."}>
        {s && <span className={`text-xs font-medium px-2 py-1 rounded-full ${s.encryptionAtRest ? "bg-verdigris text-verdigris-ink" : "bg-danger/10 text-danger"}`}>{s.encryptionAtRest ? "On" : "Off"}</span>}</Row>
      <Row title="Two-factor sign-in" hint={s?.twoFactor.enabled ? `On. ${s.twoFactor.recoveryCodesLeft} recovery code${s.twoFactor.recoveryCodesLeft === 1 ? "" : "s"} left.` : s?.twoFactor.available === false ? "Needs the server master key to be set." : "Ask for a code from an authenticator app when you sign in."}>
        {s?.twoFactor.enabled ? <button className="btn btn-sm" onClick={() => setView(view === "off" ? "" : "off")}>Turn off</button> : s?.twoFactor.available && <button className="btn btn-sm" disabled={busy} onClick={begin}>Set up</button>}</Row>
      {view === "2fa" && setup && <div className="py-3 grid gap-3 sm:grid-cols-[auto_1fr] items-start">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} width={168} height={168} alt="QR code to add this account to an authenticator app" className="rounded-md bg-white p-1 ring-1 ring-ink/10" />
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!busy && code.replace(/\s/g, "").length >= 6) confirm(); }}><p>Scan this with an authenticator app, or enter the key by hand:</p><code className="block break-all rounded bg-ink/[0.07] px-2 py-1 select-all">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
          <label className="block"><span className="block text-[13px] font-medium">6-digit code</span><input className="field mt-1 max-w-[10rem] tabular-nums tracking-widest" inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={code} onChange={(e) => setCode(e.target.value)} /></label>
          <button className="btn btn-primary btn-sm" disabled={busy || code.replace(/\s/g, "").length < 6}>Turn on</button></form></div>}
      {codes && <div className="py-3"><p className="font-medium">Save your recovery codes</p><p className="text-ink-2 text-[13px]">Each works once if you lose your phone. They are shown only now.</p>
        <ul className="mt-2 grid grid-cols-2 gap-1 font-mono text-[13px] max-w-xs">{codes.map((c) => <li key={c} className="rounded bg-ink/[0.05] px-2 py-1 select-all">{c}</li>)}</ul>
        <div className="mt-2 flex gap-2"><button className="btn btn-sm" onClick={() => navigator.clipboard?.writeText(codes.join("\n"))}>Copy</button><button className="btn btn-sm" onClick={() => setCodes(null)}>I saved them</button></div></div>}
      {view === "off" && <form className="py-3 grid gap-2 max-w-sm" onSubmit={(e) => { e.preventDefault(); if (!busy && pw && c2) disable(); }}><PasswordField value={pw} onChange={setPw} mode="login" />
        <label className="block"><span className="text-[13px] font-medium">Authenticator or recovery code</span><input className="field mt-1" value={c2} onChange={(e) => setC2(e.target.value)} autoComplete="one-time-code" /></label>
        <button className="btn btn-sm w-fit" disabled={busy || !pw || !c2}>Turn off two-factor</button></form>}

      <Row title="Password" hint="Changing it signs out every other device."><button className="btn btn-sm" onClick={() => setView(view === "pw" ? "" : "pw")}>Change</button></Row>
      {view === "pw" && <form className="py-3 grid gap-3 sm:grid-cols-2 max-w-xl items-start" onSubmit={(e) => { e.preventDefault(); if (!busy && cur && next.length >= 10) changePw(); }}>
        <label className="block"><span className="text-[13px] font-medium">Current password</span><input className="field mt-1" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></label>
        <PasswordField value={next} onChange={setNext} mode="signup" label="New password" />
        <div className="sm:col-span-2"><button className="btn btn-primary btn-sm" disabled={busy || !cur || next.length < 10}>Change password</button></div></form>}

      <Row title="Other devices" hint={others > 0 ? `${others} other device${others === 1 ? " is" : "s are"} signed in.` : "No other devices are signed in."}>
        {others > 0 && <button className="btn btn-sm" disabled={busy} onClick={() => run(async () => { await api("POST", "account/sessions/revoke-others"); setNote("Other devices signed out."); load(); })}>Sign them out</button>}</Row>
      <Row title="Activity" hint="Sign-in changes, exports and deletions on your account."><button className="btn btn-sm" onClick={openActivity}>{view === "activity" ? "Hide" : "Show"}</button></Row>
      {view === "activity" && <ul className="py-2 max-h-52 overflow-auto text-[13px] divide-y divide-rule">{(events ?? []).length === 0 ? <li className="py-2 text-ink-2">{events ? "Nothing recorded yet." : "Loading…"}</li> : events!.map((e) => <li key={e.id} className="py-1.5 flex justify-between gap-3"><span>{LABEL[e.kind] ?? e.kind}</span><span className="text-ink-3 shrink-0">{timeAgo(e.created_at)}</span></li>)}</ul>}
      <Row title="Export your data" hint="Documents, questions, answers and their citations as one JSON file."><button className="btn btn-sm" disabled={busy} onClick={exportData}>Download</button></Row>
      <Row title="Delete account" hint="Erases every document, file, answer and your login. This cannot be undone."><button className="btn btn-sm !text-danger" onClick={() => setView(view === "delete" ? "" : "delete")}>Delete…</button></Row>
      {view === "delete" && <form className="py-3 grid gap-2 max-w-sm" onSubmit={(e) => { e.preventDefault(); if (!busy && pw && word === "DELETE" && (!s?.twoFactor.enabled || c2)) del(); }}><PasswordField value={pw} onChange={setPw} mode="login" />
        {s?.twoFactor.enabled && <label className="block"><span className="text-[13px] font-medium">Authenticator or recovery code</span><input className="field mt-1" value={c2} onChange={(e) => setC2(e.target.value)} autoComplete="one-time-code" /></label>}
        <label className="block"><span className="text-[13px] font-medium">Type DELETE to confirm</span><input className="field mt-1" value={word} onChange={(e) => setWord(e.target.value)} /></label>
        <button className="btn btn-sm w-fit !bg-danger !text-paper" disabled={busy || !pw || word !== "DELETE" || (s?.twoFactor.enabled && !c2)}>Delete everything</button></form>}
    </div>
    <div role="status" aria-live="polite" className="min-h-5 mt-2 text-sm">{err ? <span className="text-danger">{err}</span> : note ? <span className="text-verdigris">{note}</span> : null}</div>
  </section>;
}
