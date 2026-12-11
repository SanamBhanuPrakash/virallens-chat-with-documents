"use client";
import { useEffect, useState } from "react";
export type Theme = "auto" | "light" | "dark";
export function useTheme() {
  const [theme, setTheme] = useState<Theme>("auto");
  useEffect(() => { const t = localStorage.getItem("vl-theme"); setTheme(t === "light" || t === "dark" ? t : "auto"); }, []);
  const set = (t: Theme) => { setTheme(t); document.documentElement.dataset.theme = t; try { t === "auto" ? localStorage.removeItem("vl-theme") : localStorage.setItem("vl-theme", t); } catch { /* private mode */ } };
  const cycle = () => set(theme === "auto" ? "dark" : theme === "dark" ? "light" : "auto");
  return { theme, set, cycle };
}
