"use client";
// Security: protection, devices, data, preferences and the Activity column.
// The request logic is that of the earlier components/Security.tsx, laid out for this screen.
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { api, ApiError, fmtBytes, timeAgo } from "@/lib/api";
import { saveBlob } from "@/lib/download";
import { useTheme, type Theme } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import { strength } from "../PasswordField";
import { Dialog, Icon, Panel, plural, shortDate, useWide, type IconName } from "./common";

export type SecurityViewProps = { email: string; onSignedOut: () => void; onShortcuts?: () => void };

type Session = { id: string; user_agent: string | null; created_at: string; last_seen_at: string };
type Sec = { twoFactor: { enabled: boolean; recoveryCodesLeft: number; available: boolean }; encryptionAtRest: boolean; sessions: Session[]; currentSession: string };
type Event = { id: number; kind: string; meta: { count?: number } | null; created_at: string };
const msg = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.");

const ACTIVITY: Record<string, [string, IconName]> = {
  "auth.password_changed": ["Password changed", "key"], "auth.password_reset": ["Password reset", "key"], "auth.2fa_enabled": ["Two-factor sign-in turned on", "shield"], "auth.2fa_disabled": ["Two-factor sign-in turned off", "shield"],
  "auth.sessions_revoked": ["Signed out other devices", "laptop"], "document.deleted": ["A document was deleted", "trash"], "document.purged": ["A deleted document's files were erased", "trash"], "account.exported": ["Data exported", "download"],
};
/** Only what the browser said about itself. No location: the server does not record one. */
function device(ua: string | null): { name: string; icon: IconName } {
  if (!ua || ua === "node") return { name: "Unknown device", icon: "laptop" };   // "node" is a proxy, not the browser
  const browser = /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\/|FxiOS\//.test(ua) ? "Firefox" : /Chrome\/|CriOS\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /CrOS/.test(ua) ? "ChromeOS" : /Linux/.test(ua) ? "Linux" : null;
  return { name: browser && os ? `${browser} on ${os}` : browser ?? os ?? ua.slice(0, 60), icon: /iPhone|Android.*Mobile|Mobile/.test(ua) ? "phone" : "laptop" };
}

function Text({ label, value, onChange, error, ...input }: { label: string; value: string; onChange: (v: string) => void; error?: string | null } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value">) {
  const id = useId();
  return <div className="fgroup"><label htmlFor={id}>{label}</label><input {...input} id={id} className="field" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} aria-describedby={error ? `${id}-e` : undefined} />
    {error && <p className="fmsg is-error" id={`${id}-e`} role="alert">{error}</p>}</div>;
}
function Password({ label, value, onChange, fresh, error }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean; error?: string | null }) {
  const id = useId(); const [show, setShow] = useState(false); const st = fresh ? strength(value) : null;
  return <div className="fgroup"><label htmlFor={id}>{label}</label>
    <div className="pw"><input className="field" id={id} type={show ? "text" : "password"} autoComplete={fresh ? "new-password" : "current-password"} maxLength={200} spellCheck={false} autoCapitalize="none" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!error || undefined} aria-describedby={`${id}-m`} />
      <button type="button" className="eye" aria-pressed={show} aria-label={`Show ${label.toLowerCase()}`} onClick={() => setShow((s) => !s)}><Icon n={show ? "eyeoff" : "eye"} /></button></div>
    <p className={`fmsg${error ? " is-error" : ""}`} id={`${id}-m`} aria-live="polite">{error ?? (st ? (value ? `${st.label}. ${st.hint}` : "At least 10 characters.") : "")}</p></div>;
}

export function SecurityView({ email, onSignedOut, onShortcuts }: SecurityViewProps) {
  const toast = useToast(); const wide = useWide(); const { theme, set: setTheme } = useTheme();
  const [s, setS] = useState<Sec | null>(null); const [failed, setFailed] = useState(false);
  const [events, setEvents] = useState<Event[] | null>(null); const [eventsFailed, setEventsFailed] = useState(false);
  const [usage, setUsage] = useState<any>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [panel, setPanel] = useState<"" | "2fa" | "pw">(""); const [ask, setAsk] = useState<"" | "off" | "delete">("");
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState(""); const [pw, setPw] = useState(""); const [next, setNext] = useState(""); const [word, setWord] = useState("");
  const pwToggle = useRef<HTMLButtonElement>(null); const twofaToggle = useRef<HTMLButtonElement>(null); const devices = useRef<HTMLDivElement>(null); const codesBox = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    api<Sec>("GET", "account/security").then((r) => { setS(r); setFailed(false); }).catch(() => setFailed(true));
    api<{ events: Event[] }>("GET", "account/activity").then((r) => { setEvents(r.events); setEventsFailed(false); }).catch(() => setEventsFailed(true));
  }, []);
  useEffect(() => { load(); api("GET", "usage").then(setUsage).catch(() => {}); }, [load]);
  useEffect(() => { if (codes) codesBox.current?.focus(); }, [codes]);

  const reset = () => { setErr(null); setCode(""); setPw(""); setNext(""); setWord(""); };
  const run = async (fn: () => Promise<void>) => { if (busy) return; setErr(null); setBusy(true); try { await fn(); } catch (e) { setErr(msg(e)); } setBusy(false); };
  const sixPlus = code.replace(/\s/g, "").length >= 6;

  const begin = () => run(async () => {
    reset();
    const r = await api<{ secret: string; otpauth: string }>("POST", "account/2fa/begin");
    const QR = (await import("qrcode")).default;
    setSetup({ secret: r.secret, qr: await QR.toDataURL(r.otpauth, { margin: 1, width: 296 }) }); setPanel("2fa");
  });
  const confirm2fa = () => run(async () => {
    const r = await api<{ recoveryCodes: string[] }>("POST", "account/2fa/confirm", { code });
    setCodes(r.recoveryCodes); setSetup(null); setPanel(""); setCode(""); toast("Two-factor sign-in is on", { tone: "ok" }); load();
  });
  const disable = () => run(async () => { await api("POST", "account/2fa/disable", { password: pw, code }); setAsk(""); reset(); setCodes(null); toast("Two-factor is off", { tone: "ok" }); load(); });
  const changePw = () => run(async () => { await api("POST", "account/password", { current: pw, next }); setPanel(""); reset(); pwToggle.current?.focus(); toast("Password changed. Your other devices were signed out.", { tone: "ok" }); load(); });
  const del = () => run(async () => { await api("POST", "account/delete", { password: pw, code: code || undefined, confirm: word }); onSignedOut(); });
  const exportData = () => run(async () => {
    const d = await api("GET", "account/export");
    saveBlob(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), "virallens-export.json"); toast("Export downloaded", { tone: "ok" }); load();
  });
  const revoke = (id?: string) => run(async () => {
    if (id) await api("DELETE", `auth/sessions/${id}`); else await api("POST", "account/sessions/revoke-others");
    setS((x) => x && { ...x, sessions: x.sessions.filter((d) => (id ? d.id !== id : d.id === x.currentSession)) });
    devices.current?.focus(); toast(id ? "Device signed out" : "Other devices signed out", { tone: "ok" }); load();
  });

  const two = s?.twoFactor;
  const others = s ? s.sessions.filter((d) => d.id !== s.currentSession).length : 0;
  const sorted = s ? [...s.sessions].sort((a, b) => Number(b.id === s.currentSession) - Number(a.id === s.currentSession)) : [];
  const activity = eventsFailed && !events ? <p className="activity-note" role="alert">Activity didn't load. <button type="button" className="link" onClick={load}>Try again</button></p>
    : !events ? <div className="skeleton" aria-label="Loading activity"><i /><i /><i /></div>
      : <>{events.length ? <ul className="activity-list">{events.map((e) => { const [label, icon] = ACTIVITY[e.kind] ?? [e.kind.replace(/[._]/g, " "), "history" as const]; return <li key={e.id}><Icon n={icon} s={16} /><div>{label}<time dateTime={e.created_at} title={new Date(e.created_at).toLocaleString()}>{timeAgo(e.created_at)}</time></div></li>; })}</ul> : <p className="activity-note">Nothing recorded yet.</p>}
        <p className="activity-note">Password, two-factor and device changes, exports and deletions are recorded here.</p></>;
  const errorLine = err && <p className="fmsg is-error" role="alert">{err}</p>;

  return <div className="work sec v-work" tabIndex={0} role="region" aria-label="Security settings"><div className="inner">
    <div className="work-head"><div><h1 id="page-title" tabIndex={-1}>Security</h1><p>{email}</p></div></div>
    {failed && <p className="banner" role="alert"><span>Security status didn't load.</span><button type="button" className="btn btn-sm" onClick={load}>Try again</button></p>}
    {!panel && !ask && errorLine}

    <h2 className="section-h">Protection</h2>
    <div className="card">
      <div className="row v-row"><div className="row-text">
        <h3>Encryption at rest {s && <span className={`badge ${s.encryptionAtRest ? "badge-ok" : "badge-bad"}`}><Icon n="lock" s={13} /> {s.encryptionAtRest ? "On" : "Off"}</span>}</h3>
        <p>{!s ? <span className="v-sk v-sk-l" /> : s.encryptionAtRest ? "Each file is sealed with its own AES-256-GCM key. Deleting a document destroys its key, so a stray copy cannot be read." : "This server has no master key configured, so files are stored without application-level encryption."}</p></div></div>

      <div>
        <div className="row v-row"><div className="row-text">
          <h3>Two-factor sign-in {two && <span className={`badge ${two.enabled ? "badge-ok" : "badge-busy"}`}>{two.enabled ? "On" : "Off"}</span>}</h3>
          <p>{!two ? <span className="v-sk v-sk-l" /> : two.enabled ? `A code from your authenticator app is required at sign-in. ${plural(two.recoveryCodesLeft, "recovery code")} left.` : two.available ? "Add a second step so a stolen password is not enough." : "Needs the server master key to be set."}</p></div>
          {two?.enabled ? <button type="button" ref={twofaToggle} className="btn btn-sm" onClick={() => { reset(); setAsk("off"); }}>Turn off</button>
            : two?.available && <button type="button" ref={twofaToggle} className="btn btn-sm" aria-expanded={panel === "2fa"} onClick={() => (panel === "2fa" ? (setPanel(""), reset()) : begin())}>{panel === "2fa" ? "Cancel" : "Set up"}</button>}</div>
        {panel === "2fa" && setup && <form noValidate className="subpanel twofa v-sub" onSubmit={(e) => { e.preventDefault(); if (sixPlus) confirm2fa(); }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="qr" src={setup.qr} width={148} height={148} alt="QR code to add this account to an authenticator app" />
          <div><p>Scan with an authenticator app, or enter the key <code className="v-secret">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>.</p>
            <Text label="6-digit code" value={code} onChange={setCode} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={8} error={err} />
            <button type="submit" className="btn btn-primary" aria-disabled={busy || !sixPlus}>Turn on</button></div></form>}
        {codes && <div className="subpanel v-sub v-codes" ref={codesBox} tabIndex={-1} role="group" aria-label="Recovery codes">
          <p><strong>Save your recovery codes.</strong> Each works once if you lose your phone. They are shown only now.</p>
          <ul className="codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="v-actions"><button type="button" className="btn btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(codes.join("\n")); toast("Recovery codes copied", { tone: "ok" }); } catch { toast("Couldn't copy. Select the codes instead.", { tone: "bad" }); } }}>Copy</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => { setCodes(null); twofaToggle.current?.focus(); }}>I saved them</button></div></div>}
      </div>

      <div>
        <div className="row v-row"><div className="row-text"><h3>Password</h3><p>Changing it signs out every other device.</p></div>
          <button type="button" ref={pwToggle} className="btn btn-sm" aria-expanded={panel === "pw"} onClick={() => { reset(); setSetup(null); setPanel(panel === "pw" ? "" : "pw"); }}>{panel === "pw" ? "Cancel" : "Change password"}</button></div>
        {panel === "pw" && <form noValidate className="subpanel v-sub" onSubmit={(e) => { e.preventDefault(); if (pw && next.length >= 10) changePw(); }}>
          <Password label="Current password" value={pw} onChange={setPw} error={err} />
          <Password label="New password" value={next} onChange={setNext} fresh />
          <button type="submit" className="btn btn-primary" aria-disabled={busy || !pw || next.length < 10}>Update password</button></form>}
      </div>
    </div>

    <h2 className="section-h" id="v-dev-h">Devices</h2>
    <div className="card"><div className="devices-block" ref={devices} tabIndex={-1} role="group" aria-labelledby="v-dev-h">
      <ul className="devices">
        {!s && !failed && [0, 1].map((i) => <li key={i} aria-hidden="true"><div className="row-text"><span className="v-sk v-sk-s" /><span className="v-sk v-sk-l" /></div></li>)}
        {sorted.map((d) => { const x = device(d.user_agent); const here = d.id === s!.currentSession; return <li key={d.id}><Icon n={x.icon} s={20} />
          <div className="row-text"><strong>{x.name}</strong><span>Signed in {shortDate(d.created_at)} · {here ? "Active now" : `Last active ${timeAgo(d.last_seen_at)}`}</span></div>
          {here ? <span className="badge">This device</span> : <button type="button" className="btn btn-sm" aria-label={`Sign out ${x.name}, signed in ${shortDate(d.created_at)}`} aria-disabled={busy} onClick={() => revoke(d.id)}>Sign out</button>}</li>; })}
      </ul>
      {s && (others > 0 ? <button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => revoke()}>Sign out all other devices</button> : <p className="muted">No other devices are signed in.</p>)}
    </div></div>

    <h2 className="section-h">Your data</h2>
    <div className="card">
      <div className="row v-row"><div className="row-text"><h3>Export your data</h3><p>Documents, questions, answers and citations as one JSON file.</p></div>
        <button type="button" className="btn btn-sm" aria-disabled={busy} onClick={exportData}><Icon n="download" s={15} /> Download</button></div>
      {usage && <div className="row"><div className="row-text"><h3>Where your data goes</h3>
        <p>Files are stored privately. {usage.ai.llmMock ? "This server uses a built-in test model, so no passage leaves it for an answer." : `To answer a question, the passages found are sent to the AI provider (${usage.ai.llm}).`} Scans and images are sent for text recognition.</p>
        <p>Using {usage.docs} of {usage.limits.docs} documents and {fmtBytes(usage.bytes)} of {fmtBytes(usage.limits.bytes)}. {usage.chats24h} of {usage.limits.chatsPerDay} questions used in the last 24 hours.</p></div></div>}
      <div className="row v-row"><div className="row-text"><h3>Delete account</h3><p>Erases every document, file, answer and your login. This cannot be undone.</p></div>
        <button type="button" className="btn btn-sm btn-danger-quiet" onClick={() => { reset(); setAsk("delete"); }}>Delete account…</button></div>
    </div>

    <h2 className="section-h">Preferences</h2>
    <div className="card">
      <div className="row"><div className="row-text"><h3>Theme</h3><p>System follows your device.</p></div>
        <fieldset className="seg"><legend className="sr-only">Theme</legend>{([["auto", "System"], ["light", "Light"], ["dark", "Dark"]] as [Theme, string][]).map(([v, l]) => <label key={v}><input type="radio" name="v-theme" value={v} checked={theme === v} onChange={() => setTheme(v)} /><span>{l}</span></label>)}</fieldset></div>
      {onShortcuts && <div className="row"><div className="row-text"><h3>Keyboard shortcuts</h3><p>Press ? anywhere to see the list.</p></div><button type="button" className="btn btn-sm" onClick={onShortcuts}>Show list</button></div>}
    </div>

    {!wide && <section className="activity-inline" aria-labelledby="v-act-h"><h2 className="section-h" id="v-act-h">Activity</h2>{activity}</section>}
  </div>

    {wide && <Panel label="Account activity" drawer={false} onClose={() => {}}>
      <div className="panel-head"><Icon n="history" s={20} /><div><h2>Activity</h2><p>This account</p></div></div>
      <div className="insp-body" tabIndex={0} role="region" aria-label="Recent activity">{activity}</div>
    </Panel>}

    {ask === "off" && <Dialog title="Turn off two-factor sign-in?" confirm="Turn off" disabled={busy || !pw || !sixPlus} error={err} onClose={() => { setAsk(""); reset(); }} onConfirm={disable}>
      <p>Your password alone will be enough to sign in.</p>
      <Password label="Password" value={pw} onChange={setPw} />
      <Text label="Authenticator or recovery code" value={code} onChange={setCode} autoComplete="one-time-code" maxLength={12} />
    </Dialog>}
    {ask === "delete" && <Dialog title="Delete your account?" confirm="Delete everything" disabled={busy || !pw || word !== "DELETE" || (!!two?.enabled && !sixPlus)} error={err} onClose={() => { setAsk(""); reset(); }} onConfirm={del}>
      <p>Every document, file, answer and your login are erased. <strong>This cannot be undone.</strong></p>
      <Password label="Password" value={pw} onChange={setPw} />
      {two?.enabled && <Text label="Authenticator or recovery code" value={code} onChange={setCode} autoComplete="one-time-code" maxLength={12} />}
      <Text label="Type DELETE to confirm" value={word} onChange={setWord} autoComplete="off" />
    </Dialog>}
  </div>;
}
