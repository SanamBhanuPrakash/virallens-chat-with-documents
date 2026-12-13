"use client";
import Link from "next/link";
import { useTheme } from "@/lib/theme";
import { useOnline } from "@/components/Offline";
import { Brand, Icon } from "@/components/icons";

export function AuthShell({ homeLink = false, offlineText = "You’re offline. Signing in needs a connection.", children }: { homeLink?: boolean; offlineText?: string; children: React.ReactNode }) {
  const { theme, cycle } = useTheme();
  const online = useOnline();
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
        <div className="auth-card">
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
