import { numbersIn, numberSupported, splitSentences } from "./verify.js";

/** Deterministic arithmetic. The model never computes: it writes {{sum: 10.9 | 11.6}} naming values it read, and code does the maths
 *  ONLY if every operand really occurs in the evidence that sentence cites. The working is printed beside the result so it can be checked. */
export type Calc = { op: string; operands: number[]; result: number };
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

/** Rewrites calculation tags in a draft. A sentence whose calculation cannot be verified is removed (never silently "fixed"). */
export function resolveCalcs(raw: string, evidence: { eid: string; content: string }[]): { raw: string; derived: number[]; calcs: Calc[]; rejected: number } {
  if (!raw.includes("{{")) return { raw, derived: [], calcs: [], rejected: 0 };
  const byId = new Map(evidence.map((e) => [e.eid, numbersIn(e.content)]));
  const head = /^\s*<<STATUS:[^>]*>>\s*/i.exec(raw)?.[0] ?? "";
  const derived: number[] = [], calcs: Calc[] = []; let rejected = 0;
  const out: string[] = [];
  for (const sentence of splitSentences(raw.slice(head.length))) {
    if (!sentence.includes("{{")) { out.push(sentence); continue; }
    const eids = [...sentence.matchAll(TAGS)].flatMap((m) => m[1]!.split(/[,;]/).map((x) => x.trim()));
    const seen = eids.flatMap((e) => byId.get(e) ?? []);
    let ok = seen.length > 0;
    const rewritten = sentence.replace(CALC_RE, (_m, opRaw: string, list: string) => {
      const op = opRaw.toLowerCase(), parts = list.split("|").map((s) => s.trim()).filter(Boolean);
      const nums = parts.map((p) => numbersIn(p)[0]);
      if (parts.length < 2 || nums.some((n) => !n || !numberSupported(n, seen))) { ok = false; return ""; }
      const values = nums.map((n) => n!.value), r = compute(op, values);
      if (r === null || !Number.isFinite(r)) { ok = false; return ""; }
      const places = op === "pct" ? 1 : Math.max(...parts.map(decimals), op === "avg" ? 1 : 0);
      const result = Number(r.toFixed(places));
      derived.push(result); calcs.push({ op, operands: values, result });
      const shown = result.toLocaleString("en-US", { maximumFractionDigits: places });
      return `${shown}${op === "pct" ? "%" : ""} (${LABEL[op]}${parts.join(SYMBOL[op])})`;
    });
    if (!ok || rewritten.includes("{{")) { rejected++; continue; }
    out.push(rewritten);
  }
  return { raw: head + out.join("\n"), derived, calcs, rejected };
}
