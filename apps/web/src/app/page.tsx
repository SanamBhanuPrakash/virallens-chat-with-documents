"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, useReducedMotion } from "motion/react";
import { api, ApiError } from "@/lib/api";
import { useTheme } from "@/lib/theme";
import { HeroSheet, Wordmark } from "@/components/art";
import { PasswordField } from "@/components/PasswordField";
import { tabKeys } from "@/lib/tabKeys";
import { OfflineBanner, useOnline } from "@/components/Offline";

const EASE = [0.32, 0.72, 0, 1] as const;
const STEPS = [
  { t: "It drafts", d: "The model writes an answer using only passages retrieved from your documents. You see it as a faded draft.", art: "draft" },
  { t: "We check it", d: "Every claim must point to a passage that really exists in your library, still current, and the numbers must match.", art: "check" },
  { t: "It cites", d: "What survives gets a numbered marker. What doesn't is removed, or the whole answer is withheld.", art: "cite" },
  { t: "You open the page", d: "One click shows the original page with the supporting line highlighted, and a magnified crop of it.", art: "page" },
];
function StepArt({ kind }: { kind: string }) {
  const bar = (y: number, w: number, o = 0.3) => <rect x="8" y={y} width={w} height="5" rx="2.5" fill="currentColor" opacity={o} />;
  return (
    <svg viewBox="0 0 120 80" className="w-full h-20 text-ink" fill="none" aria-hidden>
      {kind === "draft" && <g>{bar(12, 90, 0.18)}{bar(26, 70, 0.18)}{bar(40, 84, 0.18)}{bar(54, 50, 0.18)}</g>}
      {kind === "check" && <g>{bar(12, 90)}{bar(26, 70)}{bar(40, 84)}{bar(54, 50)}<rect x="0" y="6" width="26" height="62" fill="var(--c-mark)" opacity=".55" style={{ animation: "sweep-x 2.6s var(--ease) infinite" }} /><style>{`@keyframes sweep-x{0%{transform:translateX(-30px)}100%{transform:translateX(130px)}}`}</style></g>}
      {kind === "cite" && <g>{bar(12, 90, 0.6)}{bar(26, 70, 0.6)}<rect x="6" y="38" width="86" height="9" rx="2" fill="var(--c-mark)" /><g transform="translate(96 42)"><rect x="-9" y="-9" width="18" height="18" rx="5" fill="var(--c-ink)" /><text x="0" y="4.5" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--c-paper)">1</text></g>{bar(56, 60, 0.6)}</g>}
      {kind === "page" && <g><rect x="30" y="4" width="60" height="72" rx="3" fill="var(--page-white)" stroke="currentColor" strokeOpacity=".4" /><path d="M40 18h36M40 28h40M40 38h32M40 58h36" stroke="var(--page-ink)" strokeOpacity=".3" strokeWidth="3" strokeLinecap="round" /><rect x="38" y="43" width="44" height="7" rx="1.5" fill="var(--c-mark)" /></g>}
    </svg>
  );
}
const reveal = { initial: { opacity: 0, y: 28, filter: "blur(6px)" }, whileInView: { opacity: 1, y: 0, filter: "blur(0px)" }, viewport: { once: true, margin: "-80px" }, transition: { duration: 0.8, ease: EASE } };

export default function Home() {
  const router = useRouter(); const reduce = useReducedMotion(); const { theme, cycle } = useTheme();
  const [mode, setMode] = useState<"login" | "signup">("signup");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [code, setCode] = useState(""); const [need2fa, setNeed2fa] = useState(false);
  const online = useOnline(); const [ended, setEnded] = useState(false); const emailField = useRef<HTMLInputElement>(null);
  // sent here because the session died: say so, on the Sign in tab, ready to type
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("session") !== "ended") return;
    setEnded(true); setMode("login"); window.history.replaceState(null, "", "/"); setTimeout(() => emailField.current?.focus(), 0);
  }, []);
  const switchMode = (m: "login" | "signup") => { setMode(m); setErr(null); setNeed2fa(false); setCode(""); };
  useEffect(() => { api("GET", "auth/me").then(() => router.replace("/app")).catch(() => {}); }, [router]);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try { await api("POST", mode === "signup" ? "auth/signup" : "auth/login", mode === "login" && need2fa ? { email, password, code: code.trim() } : { email, password }); router.replace("/app"); }
    catch (x) { if (x instanceof ApiError && x.code === "needs_2fa") { setNeed2fa(true); setErr(null); setBusy(false); return; } setErr(x instanceof ApiError ? x.message : "Couldn't reach the server. If it was idle it may be waking up; try again in a few seconds."); setBusy(false); }
  }
  // `initial` must not depend on `reduce` (the server cannot know it: hydration mismatch); only the timing does.
  const line = (i: number) => ({ initial: { opacity: 0, y: 40, filter: "blur(8px)" }, animate: { opacity: 1, y: 0, filter: "blur(0px)" }, transition: reduce ? { duration: 0 } : { duration: 0.9, ease: EASE, delay: 0.1 + i * 0.12 } } as const);
  return (
    <div className="min-h-dvh relative overflow-x-clip">
      <OfflineBanner online={online}>You’re offline. Signing in needs a connection.</OfflineBanner>
      <header className="relative z-10 mx-auto max-w-[1320px] px-5 sm:px-10 pt-5 flex items-center justify-between">
        <Wordmark live />
        <div className="flex items-center gap-1">
          <button className="btn btn-ghost btn-sm" onClick={cycle} aria-label={`${theme === "dark" ? "Lamplight" : theme === "light" ? "Daylight" : "Auto theme"}. Switch theme`}>{theme === "dark" ? "Lamplight" : theme === "light" ? "Daylight" : "Auto theme"}</button>
          <button className="btn btn-sm" onClick={() => { switchMode(mode === "login" ? "signup" : "login"); document.getElementById("auth")?.scrollIntoView({ behavior: "smooth", block: "center" }); }}>{mode === "login" ? "Create account" : "Sign in"}</button>
        </div>
      </header>

      <main id="main">
        <section className="relative z-10 mx-auto max-w-[1320px] px-5 sm:px-10 pt-10 lg:pt-16 pb-20 grid lg:grid-cols-[1.02fr_0.98fr] gap-12 lg:gap-8 items-center">
          <div>
            <h1 className="font-extrabold leading-[0.93] text-[clamp(2.7rem,6.4vw,5.6rem)]" style={{ fontStretch: "86%" }}>
              <motion.span className="block" {...line(0)}>Ask your documents.</motion.span>
              <motion.span className="block" {...line(1)}><span className="hl-draw" style={{ animationDelay: "1s" }}>Check the page.</span></motion.span>
            </h1>
            <motion.p className="mt-6 text-lg text-ink-2 max-w-[46ch] leading-relaxed" {...line(2)}>
              Upload contracts, policies and reports. Every answer links to the exact line on the original page, or tells you plainly that it found nothing to cite.
            </motion.p>
            <motion.form id="auth" onSubmit={submit} className="mt-8 max-w-[440px]" aria-label={mode === "signup" ? "Create account" : "Sign in"} {...line(3)}>
              <div className="rounded-[22px] p-1.5 bg-ink/[0.045] ring-1 ring-ink/10">
                <div className="rounded-[17px] bg-surface p-5 ring-1 ring-ink/5">
                  {ended && <p id="session-ended" role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-rule bg-paper px-3 py-2.5 text-sm font-medium"><span className="dot dot-warn mt-1.5" aria-hidden />Your session ended, please sign in again.</p>}
                  <div role="tablist" aria-label="Sign in or create an account" className="grid grid-cols-2 gap-1 rounded-full bg-sunk p-1">
                    {(["login", "signup"] as const).map((m) => <button key={m} type="button" role="tab" aria-selected={mode === m} tabIndex={mode === m ? 0 : -1} onClick={() => switchMode(m)} onKeyDown={tabKeys}
                      className={`rounded-full py-2 text-sm font-semibold transition-colors duration-300 ${mode === m ? "bg-ink text-paper shadow-sm" : "text-ink-2 hover:text-ink"}`}>{m === "login" ? "Sign in" : "Sign up"}</button>)}
                  </div>
                  <h2 className="mt-4 text-lg font-bold">{mode === "signup" ? "Create your private workspace" : "Welcome back"}</h2>
                  <div className="mt-3 grid gap-3">
                    <label className="block"><span className="text-[13px] font-medium">Email</span><input ref={emailField} aria-describedby={ended ? "session-ended" : undefined} className="field mt-1" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                    <PasswordField value={password} onChange={setPassword} mode={mode} />
                  </div>
                  {mode === "login" && need2fa && <label className="block mt-3"><span className="text-[13px] font-medium">Authenticator code</span><input className="field mt-1 tabular-nums tracking-widest" inputMode="text" autoComplete="one-time-code" autoFocus required maxLength={12} placeholder="6 digits, or a recovery code" value={code} onChange={(e) => setCode(e.target.value)} /></label>}
                  <div role="alert" aria-live="polite" className="min-h-5 mt-1 text-sm text-danger">{err}</div>
                  {mode === "login" && <p className="text-xs text-ink-3 mb-1">Forgot your password? Reset by email needs mail delivery, which this server does not have set up yet.</p>}
                  <button className="btn btn-primary w-full mt-1 group !min-h-11 !justify-between !pr-1.5" disabled={busy}>
                    <span className="pl-2">{busy ? "One moment…" : mode === "signup" ? "Create workspace" : "Sign in"}</span>
                    <span className="grid place-items-center w-8 h-8 rounded-full bg-black/15 transition-transform duration-500 ease-[cubic-bezier(0.32,0.72,0,1)] group-hover:translate-x-0.5 group-hover:-translate-y-px group-hover:scale-105" aria-hidden>↗</span>
                  </button>
                </div>
              </div>
            </motion.form>
          </div>
          <HeroSheet />
        </section>

        <section className="relative z-10 border-t border-rule bg-surface/60" aria-labelledby="how">
          <div className="mx-auto max-w-[1320px] px-5 sm:px-10 py-20 lg:py-28">
            <motion.div {...reveal} className="max-w-2xl"><h2 id="how" className="text-4xl sm:text-5xl font-bold leading-[1.02]" style={{ fontStretch: "90%" }}>An answer has to earn its place on the screen.</h2>
              <p className="mt-4 text-ink-2 text-lg max-w-[52ch]">Most tools hand you fluent text and ask you to trust it. Here, text that can’t point at your own pages never gets the “verified” treatment.</p></motion.div>
            <ol className="mt-14 grid gap-px bg-rule sm:grid-cols-2 lg:grid-cols-4 rounded-3xl overflow-hidden ring-1 ring-rule">
              {STEPS.map((s, i) => (
                <motion.li key={s.t} {...reveal} transition={{ ...reveal.transition, delay: i * 0.08 }} className="bg-surface p-6 lg:p-7 flex flex-col">
                  <StepArt kind={s.art} />
                  <h3 className="mt-5 text-xl font-bold">{s.t}</h3><p className="mt-2 text-sm text-ink-2 leading-relaxed">{s.d}</p>
                </motion.li>))}
            </ol>
          </div>
        </section>

        <section className="relative z-10" aria-labelledby="promises">
          <div className="mx-auto max-w-[1320px] px-5 sm:px-10 py-20 lg:py-28 grid lg:grid-cols-[0.8fr_1.2fr] gap-12">
            <motion.div {...reveal}><h2 id="promises" className="text-4xl sm:text-5xl font-bold leading-[1.02]" style={{ fontStretch: "90%" }}>What it promises, and what it won’t.</h2>
              <p className="hand text-3xl mt-6 -rotate-2 text-ink-2">honest about the edges.</p></motion.div>
            <dl className="divide-y divide-rule border-y border-rule">
              {[
                ["Newer version, newer answers", "Upload a revised file and the old one stops being used the moment the new one is accepted. Not a minute later."],
                ["Delete means gone", "Access ends when you delete. Then the file, its text, its search index and any saved answer that quoted it are removed, and checked."],
                ["Long, table-heavy PDFs", "Columns are read in order, tables keep their headers, and every page shows how it was read: directly, by OCR, or not at all."],
                ["Documents you didn’t write", "Hidden or instruction-like text is flagged. Document text is treated as data, never as commands."],
                ["It won’t guess", "When the documents don’t say, you get a refusal, not a plausible paragraph. Simple arithmetic is done by code, not the model, only on numbers found in the cited text, with the working shown."],
              ].map(([t, d], i) => (
                <motion.div key={t} {...reveal} transition={{ ...reveal.transition, delay: i * 0.05 }} className="py-6 grid sm:grid-cols-[0.42fr_0.58fr] gap-2 sm:gap-8"><dt className="font-display text-xl font-bold" style={{ fontStretch: "92%" }}>{t}</dt><dd className="text-ink-2 leading-relaxed">{d}</dd></motion.div>))}
            </dl>
          </div>
        </section>
      </main>
      <footer className="relative z-10 mx-auto max-w-[1320px] px-5 sm:px-10 pb-10 text-sm text-ink-3 flex flex-wrap gap-x-6 gap-y-1 justify-between">
        <span>ViralLens. Built as a take-home: every claim here is something the app does.</span><span>Demo accounts are rate-limited. Please don’t upload sensitive documents to a shared demo.</span>
      </footer>
    </div>
  );
}
