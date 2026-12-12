import { api } from "./api";
export async function sha256Hex(file: File): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
/** File types both pickers offer (the server is the authority: it sniffs the bytes). */
export const ACCEPT = ".pdf,.docx,.pptx,.xlsx,.csv,.tsv,.txt,.md,.markdown,.html,.htm,.png,.jpg,.jpeg,.webp,.gif,.bmp,.json,.xml,.yaml,.yml,.py,.js,.ts,.tsx,.jsx,.java,.c,.cpp,.cs,.go,.rs,.rb,.php,.sql,.sh,.css,.log";
export type Collision = { documentId: string; name: string; versionNo: number; generation: number; status: string };
export type Duplicate = { documentId: string; name: string };
export type IntentResult = { duplicate: Duplicate } | { conflict: Collision[]; name: string } | { documentId: string; versionId: string; versionNo: number; upload: { url: string; headers: Record<string, string> } };
export const requestIntent = (file: File, sha256: string, extra: Record<string, unknown> = {}) =>
  api<IntentResult>("POST", "documents/upload-intent", { filename: file.name, size: file.size, sha256, mode: "auto", ...extra });
/** Direct browser → object storage PUT with truthful byte progress. File bytes never touch Vercel. */
export function putToStorage(url: string, headers: Record<string, string>, file: File, onProgress: (f: number) => void, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest(); x.open("PUT", url);
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => (x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(`Storage rejected the upload (${x.status}).`)));
    x.onerror = () => reject(new Error("Network error while uploading."));
    signal.addEventListener("abort", () => { x.abort(); reject(new DOMException("Upload cancelled", "AbortError")); }, { once: true });
    x.send(file);
  });
}
export const finalize = (docId: string, versionId: string) => api("POST", `documents/${docId}/versions/${versionId}/finalize`);
