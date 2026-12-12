"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { tabKeys } from "@/lib/tabKeys";
import { PasswordField } from "@/components/PasswordField";
import { useOnline } from "@/components/Offline";
import { Brand, Icon } from "@/components/icons";

type Mode = "login" | "signup";
export default function Home() {
  const router = useRouter(); const { theme, cycle } = useTheme(); const online = useOnline();
  const [mode, setMode] = useState<Mode>("signup");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [code, setCode] = useState(""); const [need2fa, setNeed2fa] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [fields, setFields] = useState<{ email?: string; password?: string; code?: string }>({}); const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false); const emailField = useRef<HTMLInputElement>(null);
  // sent here because the session died: say so, on the Sign in tab, ready to type
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("session") !== "ended") return;
    setEnded(true); setMode("login"); window.history.replaceState(null, "", "/"); setTimeout(() => emailField.current?.focus(), 0);
  }, []);
  useEffect(() => { router.prefetch("/app"); api("GET", "auth/me").then(() => router.replace("/app")).catch(() => {}); }, [router]);
  const switchMode = (m: Mode) => { setMode(m); setErr(null); setFields({}); setNeed2fa(false); setCode(""); };
  const step2 = mode === "login" && need2fa;

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const bad: typeof fields = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) bad.email = "Enter a valid email address.";
    if (!password) bad.password = "Enter your password."; else if (mode === "signup" && password.length < 10) bad.password = "Use at least 10 characters.";
    if (step2 && !code.trim()) bad.code = "Enter the code from your authenticator app.";
    setFields(bad); if (Object.keys(bad).length) return;
    setBusy(true);
    try { await api("POST", mode === "signup" ? "auth/signup" : "auth/login", step2 ? { email, password, code: code.trim() } : { email, password }); router.replace("/app"); }
    catch (x) {
      setBusy(false);
      if (x instanceof ApiError && x.code === "needs_2fa") { setNeed2fa(true); return; }
      setErr(x instanceof ApiError ? x.message : "Couldn't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    }
  }
  const title = step2 ? "Two-step verification" : mode === "signup" ? "Create your workspace" : "Welcome back";
  return (
    <div className="auth">
      <header className="auth-top"><Brand />
        <button type="button" className="icon-btn" onClick={cycle} aria-label={`Theme: ${theme}. Switch theme`} title={`Theme: ${theme}`}><span className="only-light"><Icon name="moon" /></span><span className="only-dark"><Icon name="sun" /></span></button>
      </header>
      <main id="main">
        <div className="auth-card">
          {!online && <p className="notice" role="status">You’re offline. Signing in needs a connection.</p>}
          {ended && <p id="session-ended" role="status" className="notice" style={{ marginBottom: 16 }}>Your session ended, please sign in again.</p>}
          <h1 className="auth-title">{title}</h1>
          <p className="auth-sub">{step2 ? "Enter the 6-digit code from your authenticator app, or a recovery code." : mode === "signup" ? "Private to you. Add documents and ask questions about them." : "Sign in to ask questions about your documents."}</p>
          {!step2 && <div className="tabs" role="tablist" aria-label="Sign in or create an account">
            {(["login", "signup"] as const).map((m) => <button key={m} type="button" role="tab" id={`tab-${m}`} aria-selected={mode === m} tabIndex={mode === m ? 0 : -1} onClick={() => switchMode(m)} onKeyDown={tabKeys}>{m === "login" ? "Sign in" : "Sign up"}</button>)}
          </div>}
          <form onSubmit={submit} noValidate aria-label={mode === "signup" ? "Create account" : "Sign in"}>
            {step2 ? (
              <div className="fgroup"><label htmlFor="code">Verification code</label>
                <input id="code" className="field" autoComplete="one-time-code" autoFocus maxLength={12} placeholder="123456" value={code} aria-invalid={fields.code ? true : undefined} onChange={(e) => setCode(e.target.value)} />
                {fields.code && <p className="fmsg is-error">{fields.code}</p>}</div>
            ) : (<>
              <div className="fgroup"><label htmlFor="email">Email</label>
                <input ref={emailField} id="email" className="field" type="email" autoComplete="email" required placeholder="you@company.com" value={email} aria-invalid={fields.email ? true : undefined} aria-describedby={[ended && "session-ended", fields.email && "email-msg"].filter(Boolean).join(" ") || undefined} onChange={(e) => setEmail(e.target.value)} />
                {fields.email && <p id="email-msg" className="fmsg is-error">{fields.email}</p>}</div>
              <PasswordField value={password} onChange={setPassword} mode={mode} error={fields.password} />
            </>)}
            <div role="alert" aria-live="polite" className="fmsg is-error">{err}</div>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "One moment…" : step2 ? "Verify and continue" : mode === "signup" ? "Create workspace" : "Sign in"}</button>
            {step2 && <p className="auth-alt"><button type="button" className="link" onClick={() => switchMode("login")}>Back to sign in</button></p>}
            {mode === "login" && !step2 && <p className="auth-alt muted">Forgot your password? Reset by email is not set up on this server yet.</p>}
          </form>
        </div>
      </main>
      <footer><ul className="auth-foot"><li><Icon name="lock" size={15} /> Encrypted at rest</li><li><Icon name="shield" size={15} /> Two-factor sign-in</li><li><Icon name="trash" size={15} /> Delete means gone</li></ul></footer>
    </div>
  );
}
