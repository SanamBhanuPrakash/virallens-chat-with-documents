"use client";
import { useEffect, useState } from "react";

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const sync = () => setOnline(navigator.onLine); sync();
    window.addEventListener("online", sync); window.addEventListener("offline", sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  return online;
}
/** The live region stays mounted while empty, so screen readers announce the text when it appears. */
export function OfflineBanner({ online, children }: { online: boolean; children: React.ReactNode }) {
  return <div role="status" aria-live="polite" className="relative z-20">{!online && <p className="bg-ink text-paper text-sm text-center py-1.5 px-3">{children}</p>}</div>;
}
