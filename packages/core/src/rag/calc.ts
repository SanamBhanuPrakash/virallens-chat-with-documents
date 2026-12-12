import { evidenceNumbers, numberSupported, numbersIn, splitSentences, type Num } from "./verify.js";

/** Deterministic arithmetic. The model never computes: it writes {{sum: 10.9 | 11.6}} naming values it read, and code does the maths
 *  ONLY if every operand really occurs in the evidence that sentence cites. The working is printed beside the result so it can be checked. */
export type Calc = { op: string; operands: number[]; result: number };
/** An operand is ONE value: sign or accounting parentheses, currency, digits, unit. "Q1 10.9" is refused (it would compute with the 1). */
const OPERAND = /^([-−]|\()?\s*(?:[$€£₹¥]|USD|EUR|GBP|INR)?\s*([-−])?\s*\d[\d,]*(?:\.\d+)?\s*(?:thousand|million|billion|trillion|mm|mn|bn|k|m|b|t)?\s*(?:%|USD|EUR|GBP|INR)?\s*\)?$/i;
/** Negative values as documents write them: -5, −$5, or a whole table cell in parentheses "=(1,234)". */
const NEGATIVE = /(?<![\p{L}\p{N}.,])[-−][$€£₹¥]?\d[\d,]*(?:\.\d+)?|(?<==)\s*\(\s*[$€£₹¥]?\d[\d,]*(?:\.\d+)?\s*%?\)(?=\s*(?:;|$))/gmu;
type Signed = { pos: Num[]; neg: Num[] };
const signed = (content: string): Signed => ({ pos: evidenceNumbers(content.replace(NEGATIVE, " ")), neg: (content.match(NEGATIVE) ?? []).flatMap((m) => numbersIn(m)) });
const CALC_RE = /\{\{\s*(sum|diff|avg|pct|max|min)\s*:\s*([^{}]+?)\s*\}\}/gi;
const TAGS = /\[\s*(E\d+(?:\s*[,;]\s*E\d+)*)\s*\]/g;

const decimals = (s: string) => Math.max(0, (/\.(\d+)/.exec(s)?.[1] ?? "").length);
function compute(op: string, v: number[]): number | null {
  const sum = v.reduce((a, b) => a + b, 0);
  if (op === "sum") return sum;
  if (op === "avg") return sum / v.length;
  if (op === "max") return Math.max(...v);
  if (op === "min") return Math.min(...v);
  if (v.length !== 2) return null;
  if (op === "diff") return v[0]! - v[1]!;
  return v[0] === 0 ? null : ((v[1]! - v[0]!) / Math.abs(v[0]!)) * 100;   // pct: old | new
}
const SYMBOL: Record<string, string> = { sum: " + ", diff: " − ", avg: ", ", max: ", ", min: ", ", pct: " → " };
const LABEL: Record<string, string> = { sum: "", diff: "", avg: "average of ", max: "largest of ", min: "smallest of ", pct: "change " };

const PART_OF_TABLE = /\(rows (\d+)–(\d+) of (\d+)\)/;
/** An aggregate over rows of a table we only hold a PIECE of may be missing rows: say so next to the number. A calculation whose operands
 *  all sit in one row is complete and gets no caveat. */
function coverage(op: string, parts: string[], contents: string[]): string {
  if (op !== "sum" && op !== "avg" && op !== "max" && op !== "min") return "";
  for (const content of contents) {
    const m = PART_OF_TABLE.exec(content); if (!m) continue;
    if (content.split("\n").some((l) => /^Row \d+/.test(l) && parts.every((p) => l.includes(p)))) continue;
    return `; from rows ${m[1]}–${m[2]} of ${m[3]} only`;
  }
  return "";
}
/** Rewrites calculation tags in a draft. A sentence whose calculation cannot be verified is removed (never silently "fixed"). */
export function resolveCalcs(raw: string, evidence: { eid: string; content: string }[]): { raw: string; derived: { value: number; shown: string }[]; calcs: Calc[]; rejected: number; removed: string[] } {
  if (!raw.includes("{{")) return { raw, derived: [], calcs: [], rejected: 0, removed: [] };
  const byId = new Map(evidence.map((e) => [e.eid, signed(e.content)]));
  const text = new Map(evidence.map((e) => [e.eid, e.content]));
  const head = /^\s*<<STATUS:[^>]*>>\s*/i.exec(raw)?.[0] ?? "";
  const derived: { value: number; shown: string }[] = [], calcs: Calc[] = [], removed: string[] = [];
  const out: string[] = [];
  for (const sentence of splitSentences(raw.slice(head.length))) {
    if (!sentence.includes("{{") && !sentence.includes("}}")) { out.push(sentence); continue; }
    const eids = [...sentence.matchAll(TAGS)].flatMap((m) => m[1]!.split(/[,;]/).map((x) => x.trim()));
    const pos = eids.flatMap((e) => byId.get(e)?.pos ?? []), neg = eids.flatMap((e) => byId.get(e)?.neg ?? []);
    let ok = pos.length + neg.length > 0;
    const rewritten = sentence.replace(CALC_RE, (_m, opRaw: string, list: string) => {
      const op = opRaw.toLowerCase(), parts = list.split("|").map((s) => s.trim()).filter(Boolean);
      const nums = parts.map((p) => {
        const m = OPERAND.exec(p), n = m && numbersIn(p)[0]; if (!m || !n) return null;
        const minus = !!(m[1] || m[2]);
        return numberSupported(n, minus ? neg : pos) ? { value: minus ? -n.value : n.value } : null;   // the sign must match the document too
      });
      if (parts.length < 2 || nums.some((n) => !n)) { ok = false; return ""; }
      const values = nums.map((n) => n!.value), r = compute(op, values);
      if (r === null || !Number.isFinite(r)) { ok = false; return ""; }
      const places = op === "pct" ? 1 : Math.max(...parts.map(decimals), op === "avg" ? 1 : 0);
      const result = Number(r.toFixed(places));
      calcs.push({ op, operands: values, result });
      const shown = `${result.toLocaleString("en-US", { maximumFractionDigits: places })}${op === "pct" ? "%" : ""} (${LABEL[op]}${parts.join(SYMBOL[op])}${coverage(op, parts, eids.map((e) => text.get(e) ?? ""))})`.replace(/\s+/g, " ");
      derived.push({ value: result, shown });
      return shown;
    });
    if (!ok || rewritten.includes("{{") || rewritten.includes("}}")) { removed.push(sentence.replace(TAGS, "").replace(/\{\{[^}]*\}\}|\{\{|\}\}/g, "…").replace(/\s+/g, " ").trim()); continue; }
    out.push(rewritten);
  }
  return { raw: head + out.join("\n"), derived, calcs, rejected: removed.length, removed };
}
