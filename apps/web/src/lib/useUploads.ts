"use client";
import { useCallback, useRef, useState } from "react";
import { ApiError } from "./api";
import { finalize, putToStorage, requestIntent, sha256Hex, type Collision, type Duplicate } from "./upload";

export type Target = { documentId: string; generation: number } | { collectionId: string };
export type UpItem = { id: string; name: string; collectionId?: string; phase: "hashing" | "uploading" | "verifying" | "done" | "error" | "waiting" | "duplicate"; progress: number; error?: string; duplicate?: Duplicate };
export type Pending = { id: string; file: File; sha: string; conflicts: Collision[]; collectionId?: string };

export function useUploads(onChanged: () => void, onDuplicate?: () => void, onError?: (name: string, message: string) => void) {
  const failed = useRef(onError); failed.current = onError;
  const [items, setItems] = useState<UpItem[]>([]);
  const [queue, setQueue] = useState<Pending[]>([]); const pending = queue[0] ?? null;   // several files can collide in one drop: ask about each in turn
  const held = useRef(new Map<string, { file: File; sha: string; collectionId?: string }>());   // duplicates waiting for "Upload anyway"
  const aborts = useRef(new Map<string, AbortController>());
  const patch = (id: string, p: Partial<UpItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const run = useCallback(async (id: string, file: File, sha: string, extra: Record<string, unknown>) => {
    try {
      const intent = await requestIntent(file, sha, extra);
      if ("duplicate" in intent) { held.current.set(id, { file, sha, collectionId: extra.collectionId as string | undefined }); patch(id, { phase: "duplicate", duplicate: intent.duplicate }); onDuplicate?.(); return; }
      if ("conflict" in intent) { patch(id, { phase: "waiting" }); setQueue((q) => [...q, { id, file, sha, conflicts: intent.conflict, collectionId: extra.collectionId as string | undefined }]); return; }
      const ac = new AbortController(); aborts.current.set(id, ac);
      patch(id, { phase: "uploading", progress: 0 });
      await putToStorage(intent.upload.url, intent.upload.headers, file, (f) => patch(id, { progress: f }), ac.signal);
      patch(id, { phase: "verifying", progress: 1 });
      await finalize(intent.documentId, intent.versionId);
      patch(id, { phase: "done" }); onChanged();
      setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), 1400);
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "name_conflict" && (e.details as any)?.conflict) { patch(id, { phase: "waiting" }); setQueue((q) => [...q, { id, file, sha, conflicts: (e.details as any).conflict, collectionId: extra.collectionId as string | undefined }]); return; }
      if (e?.name === "AbortError") return setItems((xs) => xs.filter((x) => x.id !== id));
      const message: string = e instanceof ApiError ? e.message : e?.message ?? "Upload failed.";
      patch(id, { phase: "error", error: message }); failed.current?.(file.name, message);
    } finally { aborts.current.delete(id); }
  }, [onChanged]);
  const start = useCallback(async (files: File[], target?: Target) => {
    const collectionId = target && "collectionId" in target ? target.collectionId : undefined;
    for (const file of files) {
      const id = crypto.randomUUID();
      setItems((xs) => [...xs, { id, name: file.name, phase: "hashing", progress: 0, collectionId }]);
      if (!file.size) { patch(id, { phase: "error", error: "This file is empty." }); failed.current?.(file.name, "This file is empty."); continue; }
      try { const sha = await sha256Hex(file); await run(id, file, sha, target && "documentId" in target ? { mode: "replace", targetDocumentId: target.documentId, expectedGeneration: target.generation } : collectionId ? { collectionId } : {}); }
      catch { patch(id, { phase: "error", error: "Could not read this file." }); }
    }
  }, [run]);
  const resolve = useCallback((choice: { replace: Collision } | "separate" | "cancel") => {
    const p = pending; setQueue((q) => q.slice(1)); if (!p) return;
    if (choice === "cancel") return setItems((xs) => xs.filter((x) => x.id !== p.id));
    patch(p.id, { phase: "hashing" });
    run(p.id, p.file, p.sha, { ...(p.collectionId && { collectionId: p.collectionId }), ...(choice === "separate" ? { mode: "new" } : { mode: "replace", targetDocumentId: choice.replace.documentId, expectedGeneration: choice.replace.generation }) });
  }, [pending, run]);
  const cancel = (id: string) => aborts.current.get(id)?.abort();
  const dismiss = (id: string) => { held.current.delete(id); setItems((xs) => xs.filter((x) => x.id !== id)); };
  const uploadAnyway = (id: string) => { const h = held.current.get(id); if (!h) return; held.current.delete(id); patch(id, { phase: "hashing", duplicate: undefined }); run(id, h.file, h.sha, { mode: "new", ...(h.collectionId && { collectionId: h.collectionId }) }); };
  return { items, pending, start, resolve, cancel, dismiss, uploadAnyway };
}
