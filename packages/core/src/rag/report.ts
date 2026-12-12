import type { Calculation, VerificationReport } from "@virallens/shared";
import { INJECTION_RE } from "../ingest.js";
import { evidenceNumbers, numberSupported, numbersIn } from "./verify.js";

/** Fixed sentences only: a reason must never quote (or paraphrase, or give the figure from) the claim that was removed. */
const REASONS: Record<string, string> = {
  uncited: "A statement did not point to any source.",
  number_not_in_evidence: "A statement gave a figure that is not in the passage it cited.",
  weak_support: "A statement did not match the wording of the passage it cited.",
  not_entailed: "A cited passage did not actually support the statement.",
  calculation_not_verified: "A calculation could not be checked against the cited values.",
  fabricated_evidence: "The draft cited a source that does not exist, so none of it was used.",
  no_supported_claims: "No statement in the draft could be verified against your documents.",
  source_changed: "A source changed or was deleted while the answer was being written.",
};
export const removalReason = (code: string) => REASONS[code.split(":")[0]!] ?? "A statement could not be verified.";

export function buildReport(x: {
  documentsSearched: number; passagesConsidered: number; checkedByModel: boolean;
  keptText: string;                       // the verified answer body: only its tagged lines are claims
  removedReasons: string[];
  calcs: { op: string; operands: number[]; result: number }[]; derived: { shown: string }[];
  elapsedMs?: number;                     // question received to verdict
}): VerificationReport {
  const kept = x.keptText.split("\n").filter((l) => /\[E\d+\]/.test(l)).map((l) => l.replace(/\s*\[E\d+\]/g, "").trim()).filter(Boolean);
  // A calculation is listed only if its working is still in the answer: the operands of a removed sentence stay removed.
  const calculations = x.calcs.filter((_, i) => { const shown = x.derived[i]?.shown; return !!shown && x.keptText.includes(shown); }) as Calculation[];
  return { checkedBy: x.checkedByModel ? "rules+model" : "rules", documentsSearched: x.documentsSearched, passagesConsidered: x.passagesConsidered, kept, removed: x.removedReasons.map((r) => ({ reason: removalReason(r) })), calculations, ...(x.elapsedMs !== undefined ? { elapsedMs: Math.round(x.elapsedMs) } : {}) };
}

/** Follow-up questions are model output shaped by untrusted files, and the user sends them back with one click. Keep only short, plain
 *  questions with no links, addresses, instruction-like wording or figures that the cited passages do not contain. */
export function safeFollowups(suggested: string[], question: string, evidence: string[], answered: string[] = []): string[] {
  // A suggestion whose every meaningful word is already in the question or the answer is just the same question again.
  const GENERIC = new Set("the and for are was were does did can could will would should what which who whom whose when where why how much many any some this that these those there with from have has its their your our his her into about amount stated state mentioned specified given".split(" "));
  const words = (s: string) => (s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((w) => !GENERIC.has(w)).map((w) => w.slice(0, 6));
  const told = new Set([question, ...answered].flatMap(words));
  const restates = (s: string) => { const w = words(s); return answered.length > 0 && w.every((x) => told.has(x)); };
  const known = [...evidence.flatMap(evidenceNumbers), ...numbersIn(question)];
  const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const seen = new Set([key(question)]);
  const out: string[] = [];
  for (const raw of suggested) {
    const s = raw.replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069<>\[\]`]/g, " ").replace(/\s+/g, " ").trim();
    if (s.length < 8 || s.length > 120 || !/[?？]$/.test(s) || seen.has(key(s)) || restates(s)) continue;
    if (/https?:|www\.|\S@\S/i.test(s) || INJECTION_RE.test(s) || !numbersIn(s).every((n) => numberSupported(n, known))) continue;
    seen.add(key(s)); out.push(s);
    if (out.length === 3) break;
  }
  return out;
}

/** Evidence ids are retrieval ranks, so a one-source answer could read "[2]". Number sources 1, 2, 3 in the order the reader meets them. */
export function renumberCitations(text: string): { text: string; map: Map<string, string> } {
  const map = new Map<string, string>();
  const out = text.replace(/\[(E\d+)\]/g, (_m, id: string) => { if (!map.has(id)) map.set(id, `E${map.size + 1}`); return `[${map.get(id)}]`; });
  return { text: out, map };
}
