"use client";
import { useCallback, useState } from "react";

/* Unsent questions, kept in this browser only. Scoped per account (a hash, so the address is not written to storage) and per
   conversation. Signing out erases them; a session that merely expired keeps them so nothing typed is lost. */
const PREFIX = "vl-draft:";
export const draftOwner = (email: string) => { let h = 2166136261; for (const ch of email.toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0)!, 16777619); return (h >>> 0).toString(36); };
export const draftKey = (owner: string, conversationId: string | null) => `${PREFIX}${owner}:${conversationId ?? "new"}`;
export const readDraft = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
export const writeDraft = (key: string, value: string) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* private mode or full: the draft just isn't kept */ } };
/** A new conversation gets its id on the first question: whatever was typed meanwhile must follow it. */
export const moveDraft = (from: string, to: string) => { const v = readDraft(from); if (!v) return; writeDraft(to, v); writeDraft(from, ""); };
export function clearDrafts() { try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k); } catch { /* nothing stored */ } }

export function useDraft(key: string): [string, (v: string) => void] {
  const [s, setS] = useState(() => ({ key, value: readDraft(key) }));
  if (s.key !== key) setS({ key, value: readDraft(key) });   // switched conversation: adjust during render, so the old text never flashes
  const set = useCallback((value: string) => { writeDraft(key, value); setS({ key, value }); }, [key]);
  return [s.key === key ? s.value : readDraft(key), set];
}
