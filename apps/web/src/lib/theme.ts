"use client";
import { useSyncExternalStore } from "react";
/** The choice is light (the default) | dark | auto (follow the system); <html data-theme> always holds the resolved light | dark (set before paint by the script in layout.tsx). */
export type Theme = "auto" | "light" | "dark";
const KEY = "vl-theme";
const listeners = new Set<() => void>();
let memory: Theme = "light";   // private mode: the choice lasts for this tab
const pref = (): Theme => { try { const t = localStorage.getItem(KEY); return t === "dark" || t === "auto" ? t : "light"; } catch { return memory; } };
const media = () => window.matchMedia("(prefers-color-scheme: dark)");
function apply() {
  const p = pref(); document.documentElement.dataset.theme = p === "auto" ? (media().matches ? "dark" : "light") : p;
  listeners.forEach((l) => l());
}
function subscribe(cb: () => void) {
  if (!listeners.size) { media().addEventListener("change", apply); window.addEventListener("storage", apply); }
  listeners.add(cb);
  return () => { listeners.delete(cb); if (!listeners.size) { media().removeEventListener("change", apply); window.removeEventListener("storage", apply); } };
}
const snapshot = () => `${pref()}|${document.documentElement.dataset.theme === "dark" ? "dark" : "light"}`;
export function setTheme(t: Theme) {
  memory = t; try { localStorage.setItem(KEY, t); } catch { /* private mode */ }
  apply();
}
export function useTheme() {
  const [theme, resolved] = useSyncExternalStore(subscribe, snapshot, () => "light|light").split("|") as [Theme, "light" | "dark"];
  // the header button always visibly changes something; "follow the system" is chosen in Security → Preferences
  const cycle = () => setTheme(resolved === "dark" ? "light" : "dark");
  return { theme, resolved, set: setTheme, cycle };
}
