"use client";
// AI summaries, one per document version. Held outside React so a summary being written survives the inspector closing, the source
// panel opening, or the same document being shown in two places; nothing is requested twice.
import { useEffect, useSyncExternalStore } from "react";
import { api, ApiError } from "./api";

export type Point = { text: string; pageStart: number; pageEnd: number; excerpt: string };
export type Summary = { versionId: string; createdAt: string; points: Point[]; coverage: { partsRead: number; partsTotal: number } };
export type SummaryState = { phase: "unknown" | "checking" | "idle" | "writing"; summary: Summary | null; error: string | null };

type DocRef = { id: string; current_version_id: string };
const EMPTY: SummaryState = { phase: "unknown", summary: null, error: null };
const store = new Map<string, SummaryState>(); const listeners = new Set<() => void>();
const keyOf = (d: DocRef) => `${d.id}:${d.current_version_id}`;
const read = (key: string) => store.get(key) ?? EMPTY;
const put = (key: string, p: Partial<SummaryState>) => { store.set(key, { ...read(key), ...p }); listeners.forEach((f) => f()); };
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const clearSummaries = () => { store.clear(); listeners.forEach((f) => f()); };

/** Looks for a summary that already exists. Costs no model call. */
export async function checkSummary(doc: DocRef) {
  const key = keyOf(doc); if (read(key).phase === "checking" || read(key).phase === "writing") return;
  put(key, { phase: "checking", error: null });
  try { const r = await api<{ summary: Summary | null }>("GET", `documents/${doc.id}/summary`); put(key, { phase: "idle", summary: r.summary }); }
  catch { put(key, { phase: "idle", error: "Couldn't check for an earlier summary." }); }
}
export async function writeSummary(doc: DocRef) {
  const key = keyOf(doc); if (read(key).phase === "writing") return;
  const refresh = !!read(key).summary;
  put(key, { phase: "writing", error: null });
  try { const r = await api<{ summary: Summary }>("POST", `documents/${doc.id}/summary`, refresh ? { refresh: true } : {}); put(key, { phase: "idle", summary: r.summary }); }
  catch (e) { put(key, { phase: "idle", error: e instanceof ApiError && e.message !== "Request failed" ? e.message : "The summary couldn't be written. Try again." }); }   // an earlier summary stays
}
export const summaryNow = (doc: DocRef) => read(keyOf(doc));
export function useSummary(doc: DocRef): SummaryState {
  const key = keyOf(doc);
  const state = useSyncExternalStore(subscribe, () => read(key), () => EMPTY);
  useEffect(() => { if (read(key).phase === "unknown") checkSummary(doc); }, [key, state.phase]);
  return state;
}
