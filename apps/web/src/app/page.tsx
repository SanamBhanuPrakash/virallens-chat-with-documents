"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { resolveBearState, useSlowWake, useWrongPulse } from "@/lib/authMotion";
import { tabKeys } from "@/lib/tabKeys";
import { AuthShell } from "@/components/AuthShell";
import { LoginBear } from "@/components/LoginBear";
import { PasswordField } from "@/components/PasswordField";
import { WakeNotice } from "@/components/WakeNotice";

type Mode = "login" | "signup";
export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signup");
  const [forgot, setForgot] = useState(false); const [forgotSent, setForgotSent] = useState(false);
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [code, setCode] = useState(""); const [need2fa, setNeed2fa] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [fields, setFields] = useState<{ email?: string; password?: string; code?: string }>({}); const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false); const [resetOk, setResetOk] = useState(false);
  const [pwFocused, setPwFocused] = useState(false); const [pwVisible, setPwVisible] = useState(false);
  const [lookTarget, setLookTarget] = useState<HTMLInputElement | null>(null);
  const emailField = useRef<HTMLInputElement | null>(null);
  const setEmailRef = useCallback((el: HTMLInputElement | null) => { emailField.current = el; setLookTarget(el); }, []);
  const slow = useSlowWake(busy);
  const { wrong, shakeKey, triggerWrong, clearWrong } = useWrongPulse();

  // sent here because the session died or a password reset succeeded: say so, on the Sign in tab, ready to type
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("session") === "ended") {
      setEnded(true); setMode("login"); window.history.replaceState(null, "", "/"); setTimeout(() => emailField.current?.focus(), 0);
    } else if (q.get("reset") === "ok") {
      setResetOk(true); setMode("login"); window.history.replaceState(null, "", "/"); setTimeout(() => emailField.current?.focus(), 0);
    }
  }, []);
  useEffect(() => { router.prefetch("/app"); api("GET", "auth/me").then(() => router.replace("/app")).catch(() => {}); }, [router]);

  const switchMode = (m: Mode) => {
    setMode(m); setForgot(false); setForgotSent(false); setErr(null); setFields({}); setNeed2fa(false); setCode(""); setBusy(false); setPwFocused(false); clearWrong();
  };
  const openForgot = () => {
    setMode("login"); setForgot(true); setForgotSent(false); setErr(null); setFields({}); setEnded(false); setResetOk(false); setBusy(false); setPwFocused(false); clearWrong();
    setTimeout(() => emailField.current?.focus(), 0);
  };
  const step2 = mode === "login" && need2fa;
  const bearState = resolveBearState({ waking: slow, wrong, pwFocused: pwFocused && !forgot && !step2, pwVisible });
  const busyText = slow ? "Starting server…" : "One moment…";

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); clearWrong();
    const bad: typeof fields = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) bad.email = "Enter a valid email address.";
    if (!password) bad.password = "Enter your password."; else if (mode === "signup" && password.length < 10) bad.password = "Use at least 10 characters.";
    if (step2 && !code.trim()) bad.code = "Enter the code from your authenticator app.";
    setFields(bad); if (Object.keys(bad).length) { triggerWrong(); return; }
    setBusy(true);
    try { await api("POST", mode === "signup" ? "auth/signup" : "auth/login", step2 ? { email, password, code: code.trim() } : { email, password }); router.replace("/app"); }
    catch (x) {
      setBusy(false);
      if (x instanceof ApiError && x.code === "needs_2fa") { setPwFocused(false); setNeed2fa(true); return; }
      triggerWrong();
      setErr(x instanceof ApiError ? x.message : "Couldn't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    }
  }

  async function submitForgot(e: React.FormEvent) {
    e.preventDefault(); setErr(null); clearWrong();
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) { setFields({ email: "Enter a valid email address." }); triggerWrong(); return; }
    setFields({}); setBusy(true);
    try {
      await api("POST", "auth/password/forgot", { email: email.trim() });
      setForgotSent(true); setBusy(false);
    } catch (x) {
      setBusy(false);
      triggerWrong();
      setErr(x instanceof ApiError ? x.message : "Couldn't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    }
  }

  const noticeId = ended ? "session-ended" : resetOk ? "reset-ok" : undefined;
  const title = forgot ? "Reset your password" : step2 ? "Two-step verification" : mode === "signup" ? "Create your workspace" : "Welcome back";
  const subtitle = forgot
    ? (forgotSent ? "Check your inbox for a link to set a new password." : "Enter your email address and we'll send a single-use reset link.")
    : step2 ? "Enter the 6-digit code from your authenticator app, or a recovery code."
    : mode === "signup" ? "Private to you. Add documents and ask questions about them."
    : "Sign in to ask questions about your documents.";

  return (
    <AuthShell shakeKey={shakeKey}>
      {ended && <p id="session-ended" role="status" className="notice" style={{ marginBottom: 16 }}>Your session ended, please sign in again.</p>}
      {resetOk && <p id="reset-ok" role="status" className="notice" style={{ marginBottom: 16 }}>Your password was updated. Sign in with your new password.</p>}
      <LoginBear state={bearState} lookTarget={lookTarget} />
      <h1 className="auth-title">{title}</h1>
      <p className="auth-sub">{subtitle}</p>
      {!step2 && !forgot && (
        <div className="tabs" role="tablist" aria-label="Sign in or create an account">
          {(["login", "signup"] as const).map((m) => (
            <button key={m} type="button" role="tab" id={`tab-${m}`} aria-selected={mode === m} tabIndex={mode === m ? 0 : -1} onClick={() => switchMode(m)} onKeyDown={tabKeys}>
              {m === "login" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>
      )}
      {forgot ? (
        forgotSent ? (
          <div style={{ marginTop: 20 }}>
            <p role="status" className="notice">If an account exists, we&apos;ve sent a link.</p>
            <p className="fmsg" style={{ marginTop: 10 }}>The link expires in 30 minutes. Check your spam folder if you don&apos;t see it.</p>
            <div style={{ marginTop: 20 }}>
              <button type="button" className="btn btn-primary btn-block" onClick={() => { switchMode("login"); setTimeout(() => emailField.current?.focus(), 0); }}>Back to sign in</button>
            </div>
            <p className="auth-alt" style={{ marginTop: 14 }}>
              <button type="button" className="link" onClick={() => { setForgotSent(false); setErr(null); setFields({}); clearWrong(); setTimeout(() => emailField.current?.focus(), 0); }}>Try another email</button>
            </p>
          </div>
        ) : (
          <form onSubmit={submitForgot} noValidate aria-label="Reset your password">
            <div className="fgroup">
              <label htmlFor="email">Email</label>
              <input ref={setEmailRef} id="email" className="field" type="email" autoComplete="email" required placeholder="you@company.com" value={email} aria-invalid={fields.email ? true : undefined} aria-describedby={fields.email ? "email-msg" : undefined} onChange={(e) => { setEmail(e.target.value); clearWrong(); }} />
              {fields.email && <p id="email-msg" className="fmsg is-error">{fields.email}</p>}
            </div>
            <div role="alert" aria-live="polite" className="fmsg is-error">{err}</div>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? busyText : "Send reset link"}</button>
            <p className="auth-alt"><button type="button" className="link" onClick={() => { switchMode("login"); setTimeout(() => emailField.current?.focus(), 0); }}>Back to sign in</button></p>
          </form>
        )
      ) : (
        <form onSubmit={submit} noValidate aria-label={mode === "signup" ? "Create account" : "Sign in"}>
          {step2 ? (
            <div className="fgroup"><label htmlFor="code">Verification code</label>
              <input ref={setLookTarget} id="code" className="field" autoComplete="one-time-code" autoFocus maxLength={12} placeholder="123456" value={code} aria-invalid={fields.code ? true : undefined} onChange={(e) => { setCode(e.target.value); clearWrong(); }} />
              {fields.code && <p id="code-msg" className="fmsg is-error">{fields.code}</p>}</div>
          ) : (<>
            <div className="fgroup"><label htmlFor="email">Email</label>
              <input ref={setEmailRef} id="email" className="field" type="email" autoComplete="email" required placeholder="you@company.com" value={email} aria-invalid={fields.email ? true : undefined} aria-describedby={[noticeId, fields.email && "email-msg"].filter(Boolean).join(" ") || undefined} onChange={(e) => { setEmail(e.target.value); clearWrong(); }} />
              {fields.email && <p id="email-msg" className="fmsg is-error">{fields.email}</p>}</div>
            <PasswordField value={password} onChange={(v) => { setPassword(v); clearWrong(); }} mode={mode} error={fields.password} onFocusChange={setPwFocused} onShowChange={setPwVisible} />
          </>)}
          <div role="alert" aria-live="polite" className="fmsg is-error">{err}</div>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? busyText : step2 ? "Verify and continue" : mode === "signup" ? "Create workspace" : "Sign in"}</button>
          {step2 && <p className="auth-alt"><button type="button" className="link" onClick={() => switchMode("login")}>Back to sign in</button></p>}
          {mode === "login" && !step2 && <p className="auth-alt"><button type="button" className="link" onClick={openForgot}>Forgot password?</button></p>}
        </form>
      )}
      {slow && <WakeNotice />}
    </AuthShell>
  );
}
