"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTheme } from "@/lib/theme";
import { useOnline } from "@/components/Offline";
import { Brand, Icon } from "@/components/icons";

export function AuthShell({
  homeLink = false,
  offlineText = "You’re offline. Signing in needs a connection.",
  shakeKey = 0,
  children,
}: {
  homeLink?: boolean;
  offlineText?: string;
  shakeKey?: number;
  children: React.ReactNode;
}) {
  const { theme, cycle } = useTheme();
  const online = useOnline();
  const cardRef = useRef<HTMLDivElement>(null);
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (!shakeKey) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setShaking(false);
    const frame = window.requestAnimationFrame(() => setShaking(true));
    const timer = window.setTimeout(() => setShaking(false), 450);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [shakeKey]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia?.("(pointer: coarse)").matches) return;

    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || raf) return;
      const { clientX, clientY } = e;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const card = cardRef.current;
        if (!card) return;
        const dx = (clientX / window.innerWidth - 0.5) * 2;
        const dy = (clientY / window.innerHeight - 0.5) * 2;
        card.style.setProperty("--rx", `${(-dy * 2.2).toFixed(2)}deg`);
        card.style.setProperty("--ry", `${(dx * 2.6).toFixed(2)}deg`);
      });
    };
    const onLeave = () => {
      const card = cardRef.current;
      if (!card) return;
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("mouseleave", onLeave);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <div className="auth">
      <header className="auth-top">
        {homeLink ? <Link href="/" style={{ textDecoration: "none", color: "inherit" }}><Brand /></Link> : <Brand />}
        <button type="button" className="icon-btn" onClick={cycle} aria-label={`Theme: ${theme}. Switch theme`} title={`Theme: ${theme}`}>
          <span className="only-light"><Icon name="moon" /></span>
          <span className="only-dark"><Icon name="sun" /></span>
        </button>
      </header>
      <main id="main">
        <div ref={cardRef} className={`auth-card${shaking ? " is-shake" : ""}`}>
          {!online && <p className="notice" role="status" style={{ marginBottom: 16 }}>{offlineText}</p>}
          {children}
        </div>
      </main>
      <footer>
        <ul className="auth-foot">
          <li><Icon name="lock" size={15} /> Encrypted at rest</li>
          <li><Icon name="shield" size={15} /> Two-factor sign-in</li>
          <li><Icon name="trash" size={15} /> Delete means gone</li>
        </ul>
      </footer>
    </div>
  );
}
