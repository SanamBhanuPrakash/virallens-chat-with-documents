/** Decrypted thumbnails, held in this process only, so that polling the library does not fetch and decrypt every page image again.
 *  Bounded in bytes and in age. Keys are version ids taken from rows the caller's own RLS-scoped query returned, so an entry can never be
 *  served for a document that is deleted, superseded or someone else's; dropping is about not KEEPING plaintext after it should be gone. */
type Entry = { ws: string; doc: string; url: string; expires: number };

export class ThumbCache {
  private map = new Map<string, Entry>();   // insertion order = least recently used first
  private epoch = 0;
  bytes = 0;
  constructor(private maxBytes = Number(process.env.THUMB_CACHE_BYTES ?? 16 * 1024 * 1024), private ttlMs = 10 * 60_000) {}

  private remove(key: string) { const e = this.map.get(key); if (e) { this.bytes -= e.url.length; this.map.delete(key); } }

  async fetch(ws: string, doc: string, versionId: string, load: () => Promise<string>): Promise<string> {
    const hit = this.map.get(versionId);
    if (hit && hit.ws === ws && hit.expires > Date.now()) { this.map.delete(versionId); this.map.set(versionId, hit); return hit.url; }
    const epoch = this.epoch;
    const url = await load();
    // something was deleted while we were loading: serve this response, but keep nothing
    if (epoch !== this.epoch || url.length > this.maxBytes) return url;
    this.remove(versionId);
    this.map.set(versionId, { ws, doc, url, expires: Date.now() + this.ttlMs }); this.bytes += url.length;
    for (const key of this.map.keys()) { if (this.bytes <= this.maxBytes) break; this.remove(key); }
    return url;
  }
  has(versionId: string) { return this.map.has(versionId); }
  dropDocument(doc: string) { this.epoch++; for (const [k, e] of this.map) if (e.doc === doc) this.remove(k); }
  dropWorkspace(ws: string) { this.epoch++; for (const [k, e] of this.map) if (e.ws === ws) this.remove(k); }
  /** Self-healing when another instance did the deleting: keep only this workspace's current versions, and nothing past its age. */
  prune(ws: string, current: Set<string>) { const now = Date.now(); for (const [k, e] of this.map) if (e.expires <= now || (e.ws === ws && !current.has(k))) this.remove(k); }
}
export const thumbCache = new ThumbCache();
