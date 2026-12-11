export type Outcome = "supported" | "partial" | "conflicting" | "insufficient";
export type EvidenceText = { eid: string; content: string };
export type Analysis =
  | { ok: true; outcome: Outcome; text: string; usedEids: string[]; dropped: { text: string; reason: string }[] }
  | { ok: false; reason: "fabricated_evidence" | "no_supported_claims"; detail?: string };

const TAG_RE = /\[\s*(E\d+(?:\s*[,;]\s*E\d+)*)\s*\]/g;
const STOP = new Set("about after again also because before being between could during each from have into more most other should since some such than that their them then there these they this those through under until very were what when where which while with would your".split(" "));
const norm = (s: string) => s.toLowerCase().normalize("NFKC");
const nums = (s: string) => (s.replace(TAG_RE, " ").match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "").replace(/\.0+$/, ""));

export function splitSentences(body: string): string[] {
  const frags = body.split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9"“(\[•*-])/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  for (const f of frags) { if (out.length && f.replace(TAG_RE, "").replace(/[\s.,;]/g, "") === "") out[out.length - 1] += " " + f; else out.push(f); }
  return out;
}

/** Deterministic provenance + grounding checks. These establish that each kept claim cites real, eligible evidence that
 *  contains its numbers and most of its content words. They do NOT prove semantic entailment. */
export function analyzeAnswer(raw: string, evidence: EvidenceText[]): Analysis {
  const byId = new Map(evidence.map((e) => [e.eid, norm(e.content)]));
  const hm = raw.match(/^\s*<<STATUS:\s*(supported|partial|conflicting|insufficient)\s*>>\s*/i);
  let outcome = (hm?.[1]?.toLowerCase() as Outcome | undefined) ?? "partial";
  const body = raw.replace(/^\s*<<STATUS:[^>]*>>\s*/i, "").trim();
  const fabricated = new Set<string>();
  for (const m of body.matchAll(TAG_RE)) for (const id of m[1]!.split(/[,;]/).map((x) => x.trim())) if (!byId.has(id)) fabricated.add(id);
  if (/\[\s*E\d+/.test(body) && fabricated.size) return { ok: false, reason: "fabricated_evidence", detail: [...fabricated].join(",") };
  if (outcome === "insufficient") return { ok: true, outcome, text: body.replace(TAG_RE, "").trim(), usedEids: [], dropped: [] };

  const kept: string[] = []; const used = new Set<string>(); const dropped: { text: string; reason: string }[] = [];
  for (const s of splitSentences(body)) {
    const eids = [...new Set([...s.matchAll(TAG_RE)].flatMap((m) => m[1]!.split(/[,;]/).map((x) => x.trim())))];
    const clean = s.replace(TAG_RE, "").replace(/\s+/g, " ").trim();
    const words = clean.split(/\s+/).filter((w) => /\p{L}/u.test(w));
    if (words.length < 4 || /[:：]$/.test(clean)) { kept.push(clean); continue; }   // headings / lead-ins carry no claim
    if (!eids.length) { dropped.push({ text: clean, reason: "uncited" }); continue; }
    const cited = eids.map((e) => byId.get(e)!).join(" ");
    const citedNums = new Set(nums(cited));
    const missing = nums(clean).filter((n) => !citedNums.has(n));
    if (missing.length) { dropped.push({ text: clean, reason: `number_not_in_evidence:${missing[0]}` }); continue; }
    const content = [...new Set((norm(clean).match(/\p{L}{5,}/gu) ?? []).filter((w) => !STOP.has(w)))];
    if (content.length >= 3) {
      const hit = content.filter((w) => cited.includes(w.slice(0, Math.max(5, w.length - 2)))).length / content.length;
      if (hit < 0.4) { dropped.push({ text: clean, reason: "weak_lexical_support" }); continue; }
    }
    eids.forEach((e) => used.add(e));
    kept.push(`${clean} ${eids.map((e) => `[${e}]`).join("")}`);
  }
  if (!used.size) return { ok: false, reason: "no_supported_claims" };
  if (dropped.length && outcome === "supported") outcome = "partial";
  return { ok: true, outcome, text: kept.join("\n"), usedEids: [...used], dropped };
}
