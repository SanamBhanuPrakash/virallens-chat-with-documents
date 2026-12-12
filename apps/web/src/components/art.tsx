"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, motion, useReducedMotion } from "motion/react";

/* ───────── Brand mark: a loupe whose lens frames a highlighted line of text ───────── */
export function LogoMark({ size = 28, live = false }: { size?: number; live?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect x="3.5" y="3.5" width="14" height="3" rx="1.5" fill="currentColor" opacity=".18" />
      <rect x="3.5" y="25.5" width="9" height="3" rx="1.5" fill="currentColor" opacity=".18" />
      <circle cx="15" cy="15" r="9.2" fill="var(--c-surface)" stroke="currentColor" strokeWidth="2.4" />
      <rect x="8.4" y="11" width="13.2" height="3.6" rx="1" fill="var(--c-mark)" style={live ? { transformOrigin: "8.4px 12.8px", animation: "hl-bar 1.4s var(--ease) infinite alternate" } : undefined} />
      <rect x="8.4" y="16.6" width="8.4" height="2" rx="1" fill="currentColor" opacity=".55" />
      <path d="M22 22l6.2 6.2" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
      <style>{`@keyframes hl-bar{from{transform:scaleX(.35)}to{transform:scaleX(1)}}`}</style>
    </svg>
  );
}
export function Wordmark({ live }: { live?: boolean }) {
  return <span className="inline-flex items-center gap-2 text-ink"><LogoMark live={live} /><span className="font-display text-[19px] font-bold tracking-tight" style={{ fontStretch: "92%" }}>ViralLens</span></span>;
}

/* ───────── The loupe (shared by the hero and the empty chat) ───────── */
export function Loupe({ size = 112, className = "", style }: { size?: number; className?: string; style?: React.CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" fill="none" className={className} style={style} aria-hidden="true">
      <defs><radialGradient id="glass" cx="35%" cy="30%" r="75%"><stop offset="0" stopColor="#fff" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity=".05" /></radialGradient></defs>
      {/* The loupe sits half on paper, half on the page background: dark ink with a paper-coloured halo reads on both, in both themes. */}
      <path d="M84 84l26 26" stroke="var(--page-white)" strokeWidth="15" strokeLinecap="round" />
      <circle cx="50" cy="50" r="40" stroke="var(--page-white)" strokeWidth="10" />
      <path d="M84 84l26 26" stroke="var(--page-ink)" strokeWidth="11" strokeLinecap="round" />
      <circle cx="50" cy="50" r="40" fill="url(#glass)" stroke="var(--page-ink)" strokeWidth="6" />
      <path d="M26 36a30 30 0 0 1 20-14" stroke="#fff" strokeOpacity=".9" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

/* ───────── Landing hero: a living sheet. The loupe travels to the exact clause the answer used. ───────── */
const CLAUSES = [
  { id: "a", ref: "7.3", text: "Either party may terminate this Agreement for convenience by giving 60 days written notice.", q: "How long is the notice period?", a: "Either side can leave with 60 days’ written notice.", src: "contract.pdf · v2 · p.2" },
  { id: "b", ref: "8.1", text: "The monthly platform fee is USD 5,200, payable in advance.", q: "What does it cost each month?", a: "USD 5,200 a month, paid in advance.", src: "contract.pdf · v2 · p.2" },
  { id: "none", ref: "", text: "", q: "Who is the CEO of Globex?", a: "Your documents don’t say.", src: "" },
];
export function HeroSheet() {
  const reduce = useReducedMotion(); const [active, setActive] = useState(0); const [auto, setAuto] = useState(true); const [typed, setTyped] = useState(0);
  const box = useRef<HTMLDivElement>(null); const refs = useRef<Record<string, HTMLElement | null>>({}); const loupe = useRef<HTMLDivElement>(null);
  const c = CLAUSES[active]!;
  useEffect(() => { if (!auto || reduce) return; const t = setInterval(() => setActive((a) => (a + 1) % CLAUSES.length), 7200); return () => clearInterval(t); }, [auto, reduce]);
  useEffect(() => { setTyped(reduce ? 999 : 0); if (reduce) return; const t = setInterval(() => setTyped((n) => n + 1), 22); return () => clearInterval(t); }, [active, reduce]);
  useLayoutEffect(() => {
    const b = box.current, l = loupe.current; if (!b || !l) return;
    const el = refs.current[c.id]; const br = b.getBoundingClientRect();
    const target = el ? { x: el.getBoundingClientRect().left - br.left + Math.min(el.offsetWidth * 0.55, 150) - 44, y: el.getBoundingClientRect().top - br.top - 44 } : { x: br.width * 0.55, y: br.height * 0.18 };
    const ctl = animate(l, { x: target.x, y: target.y, rotate: el ? -8 : 14 }, reduce ? { duration: 0 } : { type: "spring", stiffness: 70, damping: 15, mass: 1 });
    return () => ctl.stop();
  }, [active, c.id, reduce]);
  const bars = (n: number, k: string) => Array.from({ length: n }, (_, i) => <div key={k + i} className="h-[7px] rounded-full bg-[var(--page-ink)]/12" style={{ width: `${62 + ((i * 37 + k.length * 13) % 36)}%` }} />);
  const answer = c.a.slice(0, typed);
  return (
    <div className="w-full max-w-[540px] mx-auto lg:mx-0">
      <div ref={box} className="relative aspect-[5/5.6] max-sm:aspect-[5/6.6]">
        <motion.div initial={{ opacity: 0, y: 30, rotate: -4 }} animate={{ opacity: 1, y: 0, rotate: -1.4 }} transition={reduce ? { duration: 0 } : { duration: 1, ease: [0.32, 0.72, 0, 1] }}
          className="absolute inset-0 right-6 bottom-10 rounded-[3px] paper-shadow px-7 pt-8 max-sm:px-5 overflow-hidden" style={{ background: "var(--page-white)", color: "#1b2620" }}>
          <div className="font-display text-[15px] font-bold tracking-wide" style={{ fontStretch: "85%" }}>MASTER SERVICES AGREEMENT</div>
          <div className="text-[11.5px] opacity-75 mt-0.5">Acme Corp and Globex Ltd. · Effective 1 March 2025</div>
          <div className="mt-5 space-y-[9px]">{bars(3, "p")}</div>
          <p ref={(e) => { refs.current.a = e; }} className="mt-4 text-[13px] leading-[1.75] max-sm:text-[12px]"><b className="font-semibold mr-1.5">7.3</b>
            <span key={active === 0 ? "hl-a" : "a"} className={active === 0 ? "hl-draw" : ""}>{CLAUSES[0]!.text}</span></p>
          <div className="mt-3 space-y-[9px]">{bars(2, "q")}</div>
          <p ref={(e) => { refs.current.b = e; }} className="mt-4 text-[13px] leading-[1.75] max-sm:text-[12px]"><b className="font-semibold mr-1.5">8.1</b>
            <span key={active === 1 ? "hl-b" : "b"} className={active === 1 ? "hl-draw" : ""}>{CLAUSES[1]!.text}</span></p>
          <div className="mt-4 space-y-[9px]">{bars(4, "r")}</div>
          <div className="absolute bottom-3 right-5 text-[11px] opacity-70">page 2 of 14</div>
          {active === 2 && <div key="stamp" aria-hidden className="absolute right-8 top-[34%] font-display text-[26px] font-extrabold tracking-[0.12em] px-3 py-1 border-[3px] rounded-md" style={{ color: "#c0392b", borderColor: "#c0392b", animation: "stamp-in .6s var(--spring) .5s both", mixBlendMode: "multiply" }}>NO SOURCE</div>}
        </motion.div>
        {/* handwritten margin note that points at the line */}
        {active < 2 && <motion.div key={"note" + active} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.1, duration: 0.6 }} className="absolute hand text-[22px] leading-none text-[var(--page-ink)] -rotate-3 max-sm:hidden" style={{ right: 36, top: active === 0 ? "30%" : "50%" }}>
          <svg width="70" height="34" viewBox="0 0 70 34" fill="none" className="mb-1 ml-2" aria-hidden><path d="M66 28C48 30 26 24 8 6M8 6l11 1M8 6l2 11" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="120" strokeDashoffset="120" style={{ animation: "draw .9s var(--ease) 1.2s forwards" }} /></svg>
          the exact line</motion.div>}
        <div ref={loupe} className="absolute left-0 top-0 will-change-transform pointer-events-none"><Loupe size={104} /></div>
        {/* the answer card overlaps the sheet */}
        <motion.div key={"card" + active} initial={{ opacity: 0, y: 24, rotate: 4 }} animate={{ opacity: 1, y: 0, rotate: 1.6 }} transition={reduce ? { duration: 0 } : { duration: 0.7, ease: [0.32, 0.72, 0, 1], delay: 0.25 }}
          className="absolute bottom-0 left-4 right-0 max-sm:left-1 rounded-2xl bg-ink text-paper p-4 shadow-2xl" aria-live="polite">
          <div className="text-[12px] opacity-80">{c.q}</div>
          <div className="mt-1.5 text-[15.5px] leading-snug min-h-[44px]">{answer}{typed >= c.a.length && c.src && <span className="chip chip-pop !text-[#14201a]">1</span>}</div>
          <div className="mt-2 flex items-center gap-2 text-[11.5px] opacity-90"><span className={`dot ${c.src ? "dot-ok" : ""}`} />{c.src ? <>{c.src}<span className="opacity-85">· verified against the page</span></> : "Nothing to cite, so it says so"}</div>
        </motion.div>
      </div>
      <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Example questions">
        {CLAUSES.map((x, i) => <button key={x.id} aria-pressed={active === i} onClick={() => { setActive(i); setAuto(false); }} className={`btn btn-sm ${active === i ? "!bg-ink !text-paper !border-ink" : ""}`}>{x.q}</button>)}
      </div>
      <p className="mt-2 text-xs text-ink-3">An illustration of how answers are checked, not your data.</p>
    </div>
  );
}

/* ───────── Empty-state illustrations (ink line + one marker stroke) ───────── */
export function EmptyLibraryArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 200 150" className={className} fill="none" aria-hidden="true">
      <g stroke="var(--c-ink)" strokeWidth="2" strokeLinejoin="round">
        <rect x="46" y="30" width="86" height="108" rx="4" fill="var(--c-surface)" transform="rotate(-9 89 84)" />
        <rect x="62" y="22" width="86" height="108" rx="4" fill="var(--c-surface)" transform="rotate(5 105 76)" />
        <rect x="52" y="14" width="86" height="108" rx="4" fill="var(--page-white)" />
      </g>
      <g stroke="var(--page-ink)" strokeOpacity=".35" strokeWidth="2.4" strokeLinecap="round"><path d="M66 38h38M66 50h52M66 62h46M66 86h52" /></g>
      <rect x="64" y="70.5" width="56" height="9" rx="2" fill="var(--c-mark)" style={{ transformOrigin: "64px 75px", animation: "hl-in2 2.8s var(--ease) infinite alternate" }} />
      <rect x="40" y="8" width="110" height="122" rx="10" stroke="var(--c-green)" strokeWidth="2" strokeDasharray="7 7" style={{ animation: "dash 1.4s linear infinite" }} />
      <g transform="translate(138 104)"><circle r="17" fill="var(--c-green)" /><path d="M0 -8v16M-8 0h16" stroke="var(--c-green-ink)" strokeWidth="3" strokeLinecap="round" /></g>
      <style>{`@keyframes hl-in2{from{transform:scaleX(.2)}to{transform:scaleX(1)}}`}</style>
    </svg>
  );
}
export function EmptyChatArt({ className = "" }: { className?: string }) {
  return (
    <div className={`relative ${className}`} aria-hidden="true">
      <svg viewBox="0 0 220 170" fill="none" className="w-full">
        <g transform="rotate(-4 90 85)"><rect x="34" y="14" width="112" height="140" rx="4" fill="var(--page-white)" stroke="var(--c-ink)" strokeWidth="2" />
          <g stroke="var(--page-ink)" strokeOpacity=".3" strokeWidth="2.6" strokeLinecap="round"><path d="M50 38h60M50 52h78M50 66h70M50 80h40M50 108h74M50 122h58" /></g>
          <rect x="49" y="90" width="82" height="11" rx="2" fill="var(--c-mark)" style={{ transformOrigin: "49px 95px", animation: "hl-in3 2.6s var(--ease) infinite alternate" }} /></g>
        <style>{`@keyframes hl-in3{from{transform:scaleX(.15)}to{transform:scaleX(1)}}`}</style>
      </svg>
      <Loupe size={86} className="absolute" style={{ left: "46%", top: "34%", transform: "rotate(-10deg)" }} />
    </div>
  );
}
export function EmptyEvidenceArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 220 170" className={className} fill="none" aria-hidden="true">
      <rect x="62" y="16" width="96" height="130" rx="3" fill="var(--page-white)" opacity=".95" />
      <g stroke="#1b2620" strokeOpacity=".22" strokeWidth="2.6" strokeLinecap="round"><path d="M78 38h50M78 52h64M78 66h58M78 92h60M78 106h44" /></g>
      <rect x="76" y="72" width="70" height="10" rx="2" fill="var(--c-mark)" opacity=".9" />
      <g stroke="#f4d44a" strokeWidth="2" strokeLinecap="round" style={{ transformOrigin: "110px 77px", animation: "recticle 3.2s var(--ease) infinite" }}>
        <circle cx="110" cy="77" r="26" strokeDasharray="4 6" /><path d="M110 40v14M110 100v14M73 77h14M133 77h14" />
      </g>
      <style>{`@keyframes recticle{0%,100%{transform:scale(1) rotate(0)}50%{transform:scale(1.08) rotate(20deg)}}`}</style>
    </svg>
  );
}
