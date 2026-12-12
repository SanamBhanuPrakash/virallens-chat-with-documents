import type { ConversationExport } from "@virallens/shared";
import { rateHit, type Principal } from "./auth.js";
import { withTenantTx } from "./db/index.js";
import { AppError } from "./documents.js";

const notFound = () => new AppError(404, "not_found", "Conversation not found.");

export async function renameConversation(p: Principal, id: string, title: string): Promise<{ id: string; title: string }> {
  const row = await withTenantTx(p.workspaceId, async (tx) => (await tx.query("UPDATE conversations SET title=$2 WHERE id=$1 RETURNING id, title", [id, title])).rows[0]);
  if (!row) throw notFound();
  return row;
}

// ───────── Markdown export ─────────
// Titles, file names, quoted lines and answers are all shaped by uploaded files or typed text. None of it may become a link, image, HTML,
// heading or table in the exported document, or a formula if it is later pasted into a spreadsheet.
const INVISIBLE = /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;   // controls and bidirectional overrides; newline kept
const inert = (s: string) => (/^(?:[=+@]|-(?!\s))/.test(s) ? `'${s}` : s);
const oneLine = (s: string) => s.replace(INVISIBLE, " ").replace(/\s+/g, " ").trim();
/** Text that renders as itself. Bare web addresses are broken too, so a viewer does not turn text from a file into a clickable link. */
export const mdText = (s: string) => s.replace(INVISIBLE, " ").split("\n")
  .map((l) => l.replace(/[\\`*_\[\]<>|~&!]/g, "\\$&").replace(/^(\s*)([#=+]|-(?=-|\s*$))/, "$1\\$2").replace(/:\/\//g, "\\://").replace(/\bwww\./gi, (m) => `${m.slice(0, -1)}\\.`)).join("\n");
/** A code span shows its content literally, which suits file names and quotations: nothing inside it can be a link or markup. */
export const mdCode = (s: string) => `\`${inert(oneLine(s)).replace(/`/g, "'")}\``;
export function exportFileName(title: string): string {
  const base = title.normalize("NFKC").replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  if (!base) return "conversation.md";
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(base) ? `${base}-chat.md` : `${base}.md`;   // reserved device names on Windows
}

const OUTCOME_LABEL: Record<string, string> = { supported: "Supported by your documents", partial: "Partly supported", conflicting: "Sources disagree", insufficient: "Not enough evidence", revoked: "Withheld", error: "Failed" };
export type ExportMessage = { id: string; role: "user" | "assistant"; content: string; outcome: string | null; redacted: boolean };
export type ExportCitation = { message_id: string; eid: string; doc_name: string; version_no: number; page_start: number; page_end: number; excerpt: string; highlight: string[] | null; is_current: boolean };

export function renderConversation(title: string, messages: ExportMessage[], citations: ExportCitation[], exportedAt: Date): string {
  const out = [`# ${mdText(inert(oneLine(title)))}`, `Exported from ViralLens on ${exportedAt.toISOString().slice(0, 10)}. Check the cited page before relying on an answer.`];
  // Our own trailing notes are written as _italic_ lines; everything inside them is still escaped.
  const answer = (s: string) => s.split("\n").map((l) => { const note = /^_(.+)_$/.exec(l); return note ? `_${mdText(note[1]!)}_` : mdText(l); }).join("\n");
  let n = 0;
  messages.forEach((m, i) => {
    if (m.role === "user") {
      out.push(`## Question ${++n}`, mdText(m.content));
      if (messages[i + 1]?.role !== "assistant") out.push("_No answer was saved for this question._");
      return;
    }
    out.push("### Answer", `**Outcome:** ${m.redacted ? "Removed" : OUTCOME_LABEL[m.outcome ?? ""] ?? "Unknown"}`, answer(m.content));
    const mine = m.redacted ? [] : citations.filter((c) => c.message_id === m.id).sort((a, b) => Number(a.eid.slice(1)) - Number(b.eid.slice(1)));
    if (!mine.length) return;
    out.push("**Sources**", mine.map((c) => {
      // the lines that carry the claim when we know them; otherwise where the cited passage begins
      const lines = (c.highlight?.length ? c.highlight : c.excerpt.split("\n")).map(oneLine).filter(Boolean).slice(0, c.highlight?.length ? 3 : 1);
      const page = c.page_start === c.page_end ? `page ${c.page_start}` : `pages ${c.page_start}-${c.page_end}`;
      const source = `- ${mdText(`[${c.eid}]`)} ${mdCode(c.doc_name)}, version ${c.version_no}${c.is_current ? "" : " (the document has been updated since)"}, ${page}`;
      const quote = lines.map((l) => `  > ${mdCode(l.length > 300 ? `${l.slice(0, 300)}…` : l)}`).join("\n  >\n");
      return quote ? `${source}\n${quote}` : source;
    }).join("\n"));
  });
  return `${out.join("\n\n")}\n`;
}

export async function exportConversation(p: Principal, id: string): Promise<ConversationExport> {
  if ((await rateHit(`chatexport:${p.userId}`, 60)) > 20) throw new AppError(429, "rate_limited", "Too many exports. Try again in a minute.");
  return withTenantTx(p.workspaceId, async (tx) => {
    const conv = (await tx.query("SELECT title FROM conversations WHERE id=$1", [id])).rows[0];
    if (!conv) throw notFound();
    const messages = (await tx.query("SELECT id, role, content, outcome, redacted_at IS NOT NULL AS redacted FROM messages WHERE conversation_id=$1 ORDER BY created_at, role DESC", [id])).rows as ExportMessage[];
    // A tombstoned document contributes nothing, even in the moment before its answers are redacted.
    const citations = (await tx.query(
      `SELECT mc.message_id, mc.eid, mc.doc_name, mc.version_no, mc.page_start, mc.page_end, mc.excerpt, mc.highlight, (d.current_version_id = mc.version_id) AS is_current
         FROM message_citations mc JOIN documents d ON d.id=mc.document_id AND d.deleted_at IS NULL WHERE mc.message_id = ANY($1::uuid[])`, [messages.map((m) => m.id)])).rows as ExportCitation[];
    return { filename: exportFileName(conv.title), markdown: renderConversation(conv.title, messages, citations, new Date()) };
  });
}
