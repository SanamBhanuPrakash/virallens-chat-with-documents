/* Which files a question is asked of. "All" is the default and includes files added later; a folder does too; a file list is exactly
   those files. An empty file list is a real state ("nothing selected"): it blocks sending and is never widened behind the reader's back. */
export type Pick = { kind: "all" } | { kind: "folder"; id: string } | { kind: "files"; ids: string[] };
export type ApiScope = { type: "all" } | { type: "collection"; id: string } | { type: "documents"; ids: string[] };
type FileRef = { id: string; collection_id: string | null };

export const ALL: Pick = { kind: "all" };
/** The server's limit on a hand-picked list (ChatBody in @virallens/shared). */
export const MAX_FILES = 50;

export function inScope<T extends FileRef>(pick: Pick, ready: T[]): T[] {
  if (pick.kind === "all") return ready;
  if (pick.kind === "folder") return ready.filter((d) => d.collection_id === pick.id);
  const ids = new Set(pick.ids); return ready.filter((d) => ids.has(d.id));
}

/** The pick for a set of ticked files. `folder` names the folder whose box was just used, so ticking a one-file folder keeps its name. */
export function fromTicked(ticked: Set<string>, ready: FileRef[], folder?: string): Pick {
  const on = ready.filter((d) => ticked.has(d.id));
  if (ready.length && on.length === ready.length) return ALL;
  const id = folder ?? (on.length > 1 ? on[0]!.collection_id : null);
  if (id && on.length && on.every((d) => d.collection_id === id) && ready.filter((d) => d.collection_id === id).length === on.length) return { kind: "folder", id };
  return { kind: "files", ids: on.map((d) => d.id) };
}

export function toApiScope(pick: Pick, ready: FileRef[]): ApiScope {
  if (pick.kind === "all") return { type: "all" };
  if (pick.kind === "folder") return { type: "collection", id: pick.id };
  return { type: "documents", ids: inScope(pick, ready).map((d) => d.id) };
}

export function fromApiScope(s: ApiScope | null | undefined): Pick {
  if (s?.type === "collection") return { kind: "folder", id: s.id };
  if (s?.type === "documents") return { kind: "files", ids: s.ids };
  return ALL;
}

/** Why nothing can be asked with this pick, or null. */
export function scopeProblem(pick: Pick, ready: FileRef[]): string | null {
  if (!ready.length || pick.kind === "all") return null;
  const n = inScope(pick, ready).length;
  if (pick.kind === "folder") return n ? null : "This folder has no files ready to ask about.";
  if (!n) return "Nothing selected.";
  return n > MAX_FILES ? `Choose up to ${MAX_FILES} files, a whole folder, or all documents.` : null;
}

export function scopeLabel(pick: Pick, ready: FileRef[], folders: { id: string; name: string }[]): string {
  if (pick.kind === "all") return `All documents (${ready.length})`;
  if (pick.kind === "folder") return folders.find((f) => f.id === pick.id)?.name ?? "Folder";
  const n = inScope(pick, ready).length;
  return !n ? "Nothing selected" : n === 1 ? "1 file" : `${n} files`;
}
