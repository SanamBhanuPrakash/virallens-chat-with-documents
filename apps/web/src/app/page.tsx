"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/api";

export default function Home() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { api("GET", "auth/me").then(() => router.replace("/app")).catch(() => {}); }, [router]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try { await api("POST", mode === "signup" ? "auth/signup" : "auth/login", { email, password }); router.replace("/app"); }
    catch (x) { setErr(x instanceof ApiError ? x.message : "Could not reach the server."); setBusy(false); }
  }
  return (
    <main className="min-h-dvh grid lg:grid-cols-[1.15fr_1fr]">
      <section className="px-6 sm:px-12 lg:px-16 py-10 lg:py-16 flex flex-col justify-between gap-14 rule-b lg:border-b-0 lg:rule-r">
        <div className="font-display text-xl font-semibold tracking-tight">ViralLens</div>
        <div className="max-w-xl">
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold leading-[1.02]">Ask your documents. Check the page.</h1>
          <p className="mt-5 text-lg text-ink-2 max-w-[44ch]">Upload contracts, policies and reports. Every answer points to the exact passage on the original page, or says it can't find one.</p>
          <figure className="mt-10 max-w-md rounded-lg border border-rule bg-surface p-5" aria-label="Example of a cited answer">
            <p className="text-[15px] leading-relaxed">Either party may end the agreement for convenience by giving <span className="hl">60 days written notice</span>.<button type="button" className="chip" aria-label="Source 1, page 2" tabIndex={-1}>1</button></p>
            <figcaption className="mt-3 text-sm text-ink-3 flex items-center gap-2"><span className="dot dot-ok" />msa.pdf, version 2, page 2. Version 1 said 30 days; it is no longer used.</figcaption>
          </figure>
        </div>
        <p className="text-sm text-ink-3 max-w-[60ch]">Your files are private to your account. Deleting a document removes the file, its text and any answers that quoted it.</p>
      </section>
      <section className="px-6 sm:px-12 lg:px-16 py-10 lg:py-16 flex items-center">
        <form onSubmit={submit} className="w-full max-w-sm" aria-label={mode === "signup" ? "Create account" : "Sign in"}>
          <h2 className="text-2xl font-semibold">{mode === "signup" ? "Create your workspace" : "Welcome back"}</h2>
          <div className="mt-6 space-y-4">
            <label className="block"><span className="text-sm font-medium">Email</span><input className="field mt-1" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="block"><span className="text-sm font-medium">Password</span><input className="field mt-1" type="password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="pw-hint" />
              {mode === "signup" && <span id="pw-hint" className="text-xs text-ink-3">At least 10 characters.</span>}</label>
          </div>
          <div role="alert" aria-live="polite" className="min-h-6 mt-3 text-sm text-danger">{err}</div>
          <button className="btn btn-primary w-full mt-2" disabled={busy}>{busy ? "Working…" : mode === "signup" ? "Create account" : "Sign in"}</button>
          <button type="button" className="btn btn-ghost w-full mt-2" onClick={() => { setMode(mode === "signup" ? "login" : "signup"); setErr(null); }}>{mode === "signup" ? "I already have an account" : "Create a new account"}</button>
        </form>
      </section>
    </main>
  );
}
