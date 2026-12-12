export type Outcome = "supported" | "partial" | "conflicting" | "insufficient";
export type EvidenceText = { eid: string; content: string };
export type Analysis =
  | { ok: true; outcome: Outcome; text: string; usedEids: string[]; dropped: { text: string; reason: string }[]; claims: { eid: string; sentence: string }[]; paraphrased: number }
  | { ok: false; reason: "fabricated_evidence" | "no_supported_claims"; detail?: string };

const TAG_RE = /\[\s*(E\d+(?:\s*[,;]\s*E\d+)*)\s*\]/g;
const STOP = new Set("about after again also because before being between could during each from have into more most other should since some such than that their them then there these they this those through under until very were what when where which while with would your".split(" "));
const norm = (s: string) => s.toLowerCase().normalize("NFKC");

const WORDS: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, mn: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 };
export type Num = { value: number; tol: number };
/** Numeric VALUES (not strings): digits with separators/scales ("$1.2M", "1,200,000", "34.8 percent") and spelled-out numbers
 *  ("thirty", "twenty-five", "two hundred"). tol is half the stated granularity, so rounded claims match precise evidence. */
export function numbersIn(s: string): Num[] {
  const out: Num[] = []; const t = s.replace(TAG_RE, " ").toLowerCase().normalize("NFKC");
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(thousand|million|billion|trillion|mm|mn|bn|k|m|b|t)?\b/g)) {
    const raw = m[1]!.replace(/,/g, ""); const dec = raw.includes(".") ? raw.split(".")[1]!.length : 0; const sc = m[2] ? SCALE[m[2]]! : 1;
    // a trailing single letter m/b/t/k only counts as a scale when glued to the digits ("1.2m"), not words like "30 minutes"
    out.push({ value: parseFloat(raw) * sc, tol: (0.5 * 10 ** -dec) * sc + 1e-9 });
  }
  const ws = [...t.matchAll(/\b((?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)(?:[\s-]+(?:and\s+)?)?)+)/g)];
  for (const m of ws) {
    let total = 0, cur = 0, any = false;
    for (const w of m[1]!.split(/[\s-]+/).filter((x) => x && x !== "and")) {
      if (w in WORDS) { cur += WORDS[w]!; any = true; } else if (w === "hundred") { cur = (cur || 1) * 100; } else if (w in SCALE) { total += (cur || 1) * SCALE[w]!; cur = 0; }   // bare scale words ("1.2 million") are consumed by the digit parser; only count groups containing a number word
    }
    if (any) out.push({ value: total + cur, tol: 0.5 });
  }
  return out;
}
export const numberSupported = (c: Num, evidence: Num[]) => evidence.some((e) => Math.abs(Math.abs(c.value) - Math.abs(e.value)) <= Math.max(c.tol, 1e-9 * Math.abs(e.value)));

/** Some models (gpt-oss) cite as 【E1】 or ［E1］. Map fullwidth/lenticular brackets to ASCII so the tag is recognised. Single-character
 *  replacement, so it is safe to apply to each streamed chunk. */
export const normalizeBrackets = (s: string) => s.replace(/[【［〔]/g, "[").replace(/[】］〕]/g, "]");
/** Sentence ends, not fooled by common abbreviations ("approx. 5", "e.g. The", "No. 7"). */
const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|approx|vs|cf|incl|excl|Mr|Mrs|Ms|Dr|U\.S)\.)(?<!\b(?:No|Art|Sec|Fig)\.(?=\s+\d))(?<=[.!?])\s+(?=[A-Z0-9"“(\[•*-])/;
const LEADING_TAGS = /^(?:\[\s*E\d+(?:\s*[,;]\s*E\d+)*\s*\][\s.,;]*)+/;
const HAS_TAG = /\[\s*E\d+(?:\s*[,;]\s*E\d+)*\s*\]/;
/** Tags written AFTER the full stop ("Fee is 5. [E2] Term is 9. [E3]") belong to the sentence before them, never to the next one. */
export function splitSentences(body: string): string[] {
  const out: string[] = [];
  for (const line of body.split(/\n+/)) {
    const first = out.length;
    for (let f of line.split(SENTENCE_END)) {
      f = f.trim();
      const tags = LEADING_TAGS.exec(f)?.[0];
      if (tags && out.length > first && !HAS_TAG.test(out[out.length - 1]!)) { out[out.length - 1] += " " + tags.trim(); f = f.slice(tags.length).trim(); }
      if (!f) continue;
      if (out.length && f.replace(TAG_RE, "").replace(/[\s.,;]/g, "") === "") out[out.length - 1] += " " + f; else out.push(f);
    }
  }
  return out;
}

/** Cited sentences of a draft (after the STATUS header), with their evidence ids. Used to compute semantic support signals. */
export function citedSentences(raw: string): { sentence: string; eids: string[] }[] {
  const body = raw.replace(/^\s*<<STATUS:[^>]*>>\s*/i, "").trim();
  return splitSentences(body).map((s) => ({ sentence: s.replace(TAG_RE, "").replace(/\s+/g, " ").trim(), eids: [...new Set([...s.matchAll(TAG_RE)].flatMap((m) => m[1]!.split(/[,;]/).map((x) => x.trim())))] })).filter((x) => x.eids.length);
}
/** Numbers a chunk actually STATES. Row labels and the page span are added by our own chunker, so they must not "support" a claim. */
export const evidenceNumbers = (content: string) => numbersIn(content.replace(/^row \d+(?: \(cont\.\))?:/gim, "").replace(/\(pages \d+(?:–\d+)?\)/gi, "").replace(/\(rows \d+–\d+ of \d+\)/gi, ""));

const ABSENCE = /\b(not|no|nothing|none|neither|cannot|can't|don't|doesn't|didn't|isn't|aren't|wasn't|weren't|couldn't|hasn't|missing|lacks?|insufficient|unable|absent)\b/i;
const ABOUT_SOURCES = /\b(documents?|evidence|excerpts?|sources?|files?|text|information|provided|passages?|material|mention\w*|specif\w+|stated?)\b/i;
export const NOTHING_FOUND = "The documents in scope don't contain enough information to answer that.";
/** An abstention carries no citations, so it may only say that something is missing: no new numbers, links or addresses. */
function abstention(body: string, question: string): string {
  const asked = numbersIn(question);
  const kept = splitSentences(body.replace(TAG_RE, "")).map((s) => s.replace(/\s+/g, " ").trim()).filter((s) =>
    ABSENCE.test(s) && ABOUT_SOURCES.test(s) && s.split(" ").length <= 45 && !/https?:|www\.|\S@\S/i.test(s) && numbersIn(s).every((n) => n.value === 1 || numberSupported(n, asked)));
  return kept.join(" ") || NOTHING_FOUND;
}

/** Deterministic provenance + grounding checks. These establish that each kept claim cites real, eligible evidence that
 *  contains its numbers and most of its content words. They do NOT prove semantic entailment. */
export function analyzeAnswer(rawIn: string, evidence: EvidenceText[], sim?: Map<string, number>, derived: { value: number; shown: string }[] = [], question = ""): Analysis {
  const raw = normalizeBrackets(rawIn);
  const byId = new Map(evidence.map((e) => [e.eid, norm(e.content)]));
  const hm = raw.match(/^\s*<<STATUS:\s*(supported|partial|conflicting|insufficient)\s*>>\s*/i);
  let outcome = (hm?.[1]?.toLowerCase() as Outcome | undefined) ?? "partial";
  const body = raw.replace(/^\s*<<STATUS:[^>]*>>\s*/i, "").trim();
  const fabricated = new Set<string>();
  for (const m of body.matchAll(TAG_RE)) for (const id of m[1]!.split(/[,;]/).map((x) => x.trim())) if (!byId.has(id)) fabricated.add(id);
  if (/\[\s*E\d+/.test(body) && fabricated.size) return { ok: false, reason: "fabricated_evidence", detail: [...fabricated].join(",") };
  if (outcome === "insufficient") return { ok: true, outcome, text: abstention(body, question), usedEids: [], dropped: [], claims: [], paraphrased: 0 };

  const kept: string[] = []; const used = new Set<string>(); const claims: { eid: string; sentence: string }[] = []; const lowOverlap = new Set<string>(); const dropped: { text: string; reason: string }[] = [];
  for (const s of splitSentences(body)) {
    const eids = [...new Set([...s.matchAll(TAG_RE)].flatMap((m) => m[1]!.split(/[,;]/).map((x) => x.trim())))];
    const clean = s.replace(TAG_RE, "").replace(/\s+/g, " ").trim();
    const words = clean.split(/\s+/).filter((w) => /\p{L}/u.test(w));
    // Only an UNCITED, number-free fragment is a heading/lead-in: a short one with no full stop, or one that introduces what follows (":").
    // "Penalties are uncapped." is a claim, and so is anything with a number in it.
    const lead = !eids.length && !/\d/.test(clean) && !numbersIn(clean).some((n) => n.value > 1)
      && (/[:：]$/.test(clean) ? words.length <= 14 : words.length < 4 && (!/[.!?。]$/.test(clean) || /^(yes|no|in short|in summary|summary)[.,!]?$/i.test(clean)));
    if (lead) { kept.push(clean); continue; }
    if (!eids.length) { dropped.push({ text: clean, reason: "uncited" }); continue; }
    const cited = eids.map((e) => byId.get(e)!).join(" ");
    // derived = computed by calc.ts from cited values; it vouches ONLY for the sentence that shows that working
    const citedNums = [...evidenceNumbers(cited), ...derived.filter((d) => clean.includes(d.shown)).map((d) => ({ value: d.value, tol: 1e-9 }))];
    const claimNums = numbersIn(clean);
    const missing = claimNums.filter((n) => !numberSupported(n, citedNums));
    if (missing.length) { dropped.push({ text: clean, reason: `number_not_in_evidence:${missing[0]!.value}` }); continue; }
    const content = [...new Set((norm(clean).match(/\p{L}{5,}/gu) ?? []).filter((w) => !STOP.has(w)))];
    if (content.length >= 3) {
      const hit = content.filter((w) => cited.includes(w.slice(0, Math.max(5, w.length - 2)))).length / content.length;
      if (hit < 0.45) {
        // different words for the same thing ("staff" vs "employees"). Anchored numbers or semantic similarity to the cited passage rescue it;
        // with neither, near-zero word overlap means we cannot show the claim comes from the cited text.
        const anchored = claimNums.length > 0, semantic = (sim?.get(clean) ?? 0) >= 0.5;
        if (hit < 0.2 && !anchored && !semantic) { dropped.push({ text: clean, reason: "weak_support" }); continue; }
        lowOverlap.add(clean);
      }   // paraphrase: kept, flagged for the UI as "check the source"
    }
    eids.forEach((e) => { used.add(e); claims.push({ eid: e, sentence: clean }); });
    kept.push(`${clean} ${eids.map((e) => `[${e}]`).join("")}`);
  }
  if (!used.size) return { ok: false, reason: "no_supported_claims" };
  if (dropped.length && outcome === "supported") outcome = "partial";
  return { ok: true, outcome, text: kept.join("\n"), usedEids: [...used], dropped, claims, paraphrased: lowOverlap.size };
}

const toks = (s: string) => [...new Set((norm(s).match(/[\p{L}\p{N}][\p{L}\p{N}.,%]*/gu) ?? []).map((t) => t.replace(/[.,]+$/, "")).filter((t) => t.length >= 3))];
const same = (a: string, b: string) => a === b || (a.length >= 6 && b.length >= 6 && a.slice(0, 5) === b.slice(0, 5));
/** Which lines of the cited chunk carry the claim. Heuristic token coverage; the rest of the chunk is shown as context only. */
export function pickLines(content: string, sentences: string[]): number[] {
  const lines = content.split("\n"); const st = sentences.flatMap(toks); const hit = new Set<number>(); let best = -1, bestScore = 0;
  lines.forEach((l, i) => {
    const lt = toks(l); if (!lt.length) return;
    const score = lt.filter((t) => st.some((s) => same(s, t))).length / lt.length;
    if (score > bestScore) { bestScore = score; best = i; }
    if (score >= 0.6 && lt.length >= 2) hit.add(i);
  });
  if (!hit.size && best >= 0 && bestScore >= 0.34) hit.add(best);
  return [...hit].sort((a, b) => a - b);
}
