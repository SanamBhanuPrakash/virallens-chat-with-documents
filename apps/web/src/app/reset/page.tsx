"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { resolveBearState, useSlowWake, useWrongPulse } from "@/lib/authMotion";
import { AuthShell } from "@/components/AuthShell";
import { LoginBear } from "@/components/LoginBear";
import { PasswordField } from "@/components/PasswordField";
import { WakeNotice } from "@/components/WakeNotice";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [fieldErr, setFieldErr] = useState<string | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [pwFocused, setPwFocused] = useState(false);
  const [pwVisible, setPwVisible] = useState(false);
  const slow = useSlowWake(busy);
  const { wrong, shakeKey, triggerWrong, clearWrong } = useWrongPulse();

  useEffect(() => {
    const readHash = () => {
      const raw = window.location.hash.replace(/^#/, "");
      const t = new URLSearchParams(raw).get("token")?.trim() ?? "";
      if (window.location.hash) {
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      }
      setToken((prev) => t || (prev ?? ""));
    };
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  const bearState = resolveBearState({ waking: slow, wrong: wrong || token === "", pwFocused: Boolean(token) && !done && pwFocused, pwVisible });
  const busyText = slow ? "Starting server…" : "One moment…";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    clearWrong();
    if (!password) { setFieldErr("Enter a new password."); triggerWrong(); return; }
    if (password.length < 10) { setFieldErr("Use at least 10 characters."); triggerWrong(); return; }
    if (password.length > 200) { setFieldErr("Use at most 200 characters."); triggerWrong(); return; }
    if (!token) { setErr("This reset link is invalid or has expired."); triggerWrong(); return; }
    setFieldErr(undefined);
    setBusy(true);
    try {
      await api("POST", "auth/password/reset", { token, password });
      setDone(true);
      router.replace("/?reset=ok");
    } catch (x) {
      setBusy(false);
      triggerWrong();
      setErr(x instanceof ApiError ? x.message : "Couldn't reach the server. If it was idle it may be waking up; try again in a few seconds.");
    }
  }

  return (
    <AuthShell homeLink shakeKey={shakeKey} offlineText="You’re offline. Resetting your password needs a connection.">
      <LoginBear state={bearState} message={token === "" ? "This reset link is missing." : undefined} />
      {token === null ? (
        <>
          <h1 className="auth-title">Choose a new password</h1>
          <p className="auth-sub" role="status">Checking your reset link…</p>
        </>
      ) : done ? (
        <>
          <h1 className="auth-title">Password updated</h1>
          <p className="auth-sub" role="status">Taking you back to sign in…</p>
          <div style={{ marginTop: 20 }}>
            <Link href="/?reset=ok" className="btn btn-primary btn-block">Back to sign in</Link>
          </div>
        </>
      ) : !token ? (
        <>
          <h1 className="auth-title">Reset link missing</h1>
          <p className="auth-sub">This reset link is missing or incomplete. Request a new one from the sign-in page.</p>
          <div style={{ marginTop: 20 }}>
            <Link href="/" className="btn btn-primary btn-block">Back to sign in</Link>
          </div>
        </>
      ) : (
        <>
          <h1 className="auth-title">Choose a new password</h1>
          <p className="auth-sub">Set a new password for your account. Any signed-in devices will be signed out.</p>
          <form onSubmit={submit} noValidate aria-label="Choose a new password">
            <PasswordField
              value={password}
              onChange={(v) => { setPassword(v); clearWrong(); }}
              mode="signup"
              label="New password"
              error={fieldErr}
              onFocusChange={setPwFocused}
              onShowChange={setPwVisible}
            />
            <div role="alert" aria-live="polite" className="fmsg is-error">{err}</div>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? busyText : "Save new password"}</button>
            <p className="auth-alt"><Link href="/" className="link">Back to sign in</Link></p>
          </form>
        </>
      )}
      {slow && <WakeNotice />}
    </AuthShell>
  );
}
