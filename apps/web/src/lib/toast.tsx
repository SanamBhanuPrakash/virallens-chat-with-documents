"use client";
import { createContext, useCallback, useContext, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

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
      <div className="fixed top-[68px] right-4 z-[60] flex flex-col items-end gap-2 pointer-events-none max-sm:right-2 max-sm:left-2 max-sm:items-stretch" role="status" aria-live="polite">
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div key={t.id} layout initial={{ opacity: 0, x: 24, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} exit={{ opacity: 0, x: 24, scale: 0.96 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="pointer-events-auto flex items-center gap-3 max-w-[min(32rem,100%)] rounded-[20px] bg-ink text-paper pl-4 pr-2 py-2 text-sm shadow-xl">
              <span className={`dot ${t.tone === "ok" ? "dot-ok" : t.tone === "bad" ? "dot-bad" : ""}`} /><span className="min-w-0 [overflow-wrap:anywhere]">{t.text}</span>
              {t.action && <button className="rounded-full px-3 py-1 text-xs font-semibold bg-paper/15 hover:bg-paper/25" onClick={() => { t.action!.run(); setItems((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>}
            </motion.div>))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}
