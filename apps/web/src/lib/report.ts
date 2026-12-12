/* How the server says it checked an answer. Every field is treated as optional: older answers have none. */
import type { Calculation, VerificationReport } from "@virallens/shared";
export type Report = Partial<VerificationReport> & { elapsedMs?: number };

/** Reasons arrive as fixed sentences (they never quote what was removed): say each once, with how often. */
export function removedByReason(removed: { reason: string }[]): { reason: string; count: number }[] {
  const n = new Map<string, number>();
  for (const r of removed) { const t = r.reason.trim() || "A statement could not be verified."; n.set(t, (n.get(t) ?? 0) + 1); }
  return [...n].map(([reason, count]) => ({ reason, count }));
}
const num = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 6 }).replace("-", "−");
const term = (v: number) => (v < 0 ? `(${num(v)})` : num(v));
/** "48.2 − 41.7 = 6.5": the arithmetic the server did, written out so it can be checked by hand. */
export function working({ op, operands, result }: Calculation): string {
  const list = operands.map(num).join(", ");
  if (op === "sum") return `${operands.map(term).join(" + ")} = ${num(result)}`;
  if (op === "diff") return `${operands.map(term).join(" − ")} = ${num(result)}`;
  if (op === "avg") return `average of ${list} = ${num(result)}`;
  if (op === "max") return `largest of ${list} = ${num(result)}`;
  if (op === "min") return `smallest of ${list} = ${num(result)}`;
  if (op === "pct") return `change from ${num(operands[0]!)} to ${num(operands[1]!)} = ${num(result)}%`;
  return `${op} of ${list} = ${num(result)}`;   // a newer server may know an operation this page does not
}
export const plainCites = (s: string) => s.replace(/\[E(\d+)\]/g, "[$1]");
