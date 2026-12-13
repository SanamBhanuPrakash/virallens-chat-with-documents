"use client";
import { useEffect, useState } from "react";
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
  const [shaking, setShaking] = useState(false);

  useEffect(() => {
    if (!shakeKey) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    setShaking(false);
    const frame = window.requestAnimationFrame(() => setShaking(true));
    const timer = window.setTimeout(() => setShaking(false), 380);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [shakeKey]);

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
        <div className={`auth-card${shaking ? " is-shake" : ""}`}>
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
