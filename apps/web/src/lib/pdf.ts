// Browser-side pdf.js, served as an unbundled static asset (webpack mangles its ESM bundle).
type PDF = import("pdfjs-dist").PDFDocumentProxy;
import { api } from "./api";

const cache = new Map<string, Promise<PDF>>();
let lib: Promise<any> | undefined;
async function pdfjs() {
  // @ts-expect-error runtime URL, served from /public
  lib ??= import(/* webpackIgnore: true */ "/pdfjs/pdf.min.mjs").then((m: any) => { m.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs"; return m; });
  return lib;
}
export function loadPdf(docId: string, versionId: string): Promise<PDF> {
  if (cache.has(versionId)) return cache.get(versionId)!;
  const pr = (async () => {
    const m = await pdfjs();
    const s = await api<{ url: string; mime: string }>("GET", `documents/${docId}/source-url?versionId=${versionId}`);
    if (s.mime !== "application/pdf") throw new Error("not-pdf");
    const buf = await (await fetch(s.url)).arrayBuffer();
    return m.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise as Promise<PDF>;
  })();
  pr.catch(() => cache.delete(versionId)); cache.set(versionId, pr); return pr;
}
export function forgetPdf(versionId: string) { cache.delete(versionId); }
