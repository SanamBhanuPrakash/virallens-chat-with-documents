export type SseEvent = { event: string; data: unknown };
/** Incremental SSE parser: tolerates arbitrary chunk boundaries, CRLF, multi-line data, comments (heartbeats), malformed JSON. */
export class SseParser {
  private buf = ""; private event = "message"; private data: string[] = [];
  push(chunk: string): SseEvent[] {
    this.buf += chunk; const out: SseEvent[] = [];
    let i: number;
    while ((i = this.buf.search(/\r\n|\n|\r/)) >= 0) {
      if (this.buf[i] === "\r" && i === this.buf.length - 1) break; // a lone trailing CR may be the first half of CRLF: wait for more bytes
      const nl = this.buf.slice(i).startsWith("\r\n") ? 2 : 1;
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + nl);
      if (line === "") { if (this.data.length) { try { out.push({ event: this.event, data: JSON.parse(this.data.join("\n")) }); } catch { /* drop malformed event */ } } this.event = "message"; this.data = []; continue; }
      if (line.startsWith(":")) continue;
      const c = line.indexOf(":"); const f = c < 0 ? line : line.slice(0, c); let v = c < 0 ? "" : line.slice(c + 1); if (v.startsWith(" ")) v = v.slice(1);
      if (f === "event") this.event = v; else if (f === "data") this.data.push(v);
    }
    return out;
  }
}
export async function streamChat(ticket: string, body: unknown, onEvent: (e: SseEvent) => void, signal: AbortSignal) {
  const direct = process.env.NEXT_PUBLIC_API_DIRECT_ORIGIN ?? "http://localhost:4000";
  const res = await fetch(`${direct}/v1/chat/stream`, { method: "POST", signal, credentials: "omit", headers: { "content-type": "application/json", authorization: `Bearer ${ticket}` }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); throw Object.assign(new Error(j?.error?.message ?? "Could not start the answer."), { code: j?.error?.code }); }
  const reader = res.body.getReader(); const dec = new TextDecoder(); const p = new SseParser();
  for (;;) { const { done, value } = await reader.read(); if (done) break; for (const e of p.push(dec.decode(value, { stream: true }))) onEvent(e); }
}
