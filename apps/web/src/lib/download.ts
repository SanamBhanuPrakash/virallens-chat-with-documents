import { api } from "./api";

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** The file as it was uploaded. The link is short-lived (and single-use for encrypted files), so it is fetched at once and saved from
 *  memory: navigating to it would show some types in the tab instead of saving them, under a meaningless name. */
export async function downloadOriginal(documentId: string): Promise<string> {
  const s = await api<{ url: string; name: string }>("GET", `documents/${documentId}/source-url`);
  const res = await fetch(s.url, { credentials: "omit" }).catch(() => null);
  if (!res?.ok) throw new Error("The file couldn't be fetched. Try again.");
  saveBlob(await res.blob(), s.name);
  return s.name;
}
