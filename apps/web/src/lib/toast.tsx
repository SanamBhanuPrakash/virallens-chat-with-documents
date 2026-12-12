"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { Icon } from "@/components/icons";

type T = { id: number; text: string; tone: "ok" | "bad" | "info"; action?: { label: string; run: () => void } };
const Ctx = createContext<(text: string, opts?: { tone?: T["tone"]; action?: T["action"] }) => void>(() => {});
export const useToast = () => useContext(Ctx);
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<T[]>([]);
  const push = useCallback((text: string, opts: { tone?: T["tone"]; action?: T["action"] } = {}) => {
    const id = Date.now() + Math.random(); setItems((x) => [...x.filter((y) => y.text !== text).slice(-2), { id, text, tone: opts.tone ?? "info", action: opts.action }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), opts.action ? 7000 : 4200);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div id="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className="toast">
            <Icon name={t.tone === "ok" ? "check" : t.tone === "bad" ? "alert" : "info"} size={16} /><span className="toast-text">{t.text}</span>
            {t.action && <button type="button" className="toast-act" onClick={() => { t.action!.run(); setItems((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>}
          </div>))}
      </div>
    </Ctx.Provider>
  );
}
