// Shared demo engine for the round-three themes: same data and behaviour, ten different interfaces.
window.VL = (() => {
  const docs = [
    { id: "hb", name: "Employee Handbook.docx", short: "Handbook", color: "#2f6bff", pages: { 4: ["3.1 Employment is confirmed in writing.", "3.2 Probation lasts six months from the start date.", "3.3 During probation either side gives one week of notice.", "3.4 Probation may be extended once, by no more than three months."], 6: ["5.1 Annual leave is twenty-five days.", "5.2 Up to five unused days carry over to the next year."] } },
    { id: "msa", name: "Vendor Agreement.pdf", short: "Vendor", color: "#e0552f", pages: { 7: ["7.1 Either party may terminate with sixty days of written notice.", "7.2 Invoiced fees remain payable within thirty days.", "7.3 Confidential information is returned within fourteen days."] } },
    { id: "sales", name: "Sales 2026.xlsx", short: "Sales", color: "#0f9d6e", pages: { 1: ["Region | Q1 | Q2 | Q3", "Berlin | 41,300 | 44,900 | 48,200", "Madrid | 30,100 | 31,000 | 33,500"] } },
    { id: "sec", name: "Security Policy.pdf", short: "Security", color: "#a23bd1", pages: { 2: ["2.1 Laptops must use full-disk encryption.", "2.2 A lost device is reported within one hour.", "2.3 Records are retained for seven years."] } },
  ];
  const bank = [
    { keys: ["probation", "trial"], q: "How long is probation, and can it be extended?", claims: [["Probation lasts six months.", "hb", 4, 1], ["It can be extended once, by up to three months.", "hb", 4, 3]] },
    { keys: ["leave", "holiday", "vacation"], q: "How much annual leave do I get?", claims: [["You get twenty-five days of annual leave.", "hb", 6, 0], ["Up to five unused days carry over.", "hb", 6, 1]] },
    { keys: ["notice", "terminate", "termination", "contract"], q: "How much notice ends the vendor contract?", claims: [["The vendor contract needs sixty days of written notice.", "msa", 7, 0], ["Invoiced fees are still due within thirty days.", "msa", 7, 1]] },
    { keys: ["berlin", "revenue", "sales", "sold"], q: "What did Berlin sell in Q3?", claims: [["Berlin sold 48,200 in Q3.", "sales", 1, 1]] },
    { keys: ["laptop", "lost", "device", "security"], q: "What if I lose my laptop?", claims: [["Report a lost device within one hour.", "sec", 2, 1], ["Laptops must use full-disk encryption.", "sec", 2, 0]] },
  ];
  const gone = new Set(), still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms) => new Promise((r) => setTimeout(r, still ? 0 : ms));
  const doc = (id) => docs.find((d) => d.id === id);
  let busy = false;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  function match(q) {
    const t = q.toLowerCase(); let best = null, score = 0;
    for (const b of bank) { const s = b.keys.filter((k) => t.includes(k)).length; if (s > score && !gone.has(b.claims[0][1])) { best = b; score = s; } }
    return best;
  }
  /** h: {start(q), passages(refs), claim(c), word(c, w), checked(c), done(claims), refuse(text)} — all optional. */
  async function ask(q, h) {
    if (busy || !q.trim()) return; busy = true;
    h.start?.(q); await wait(500);
    const hit = match(q);
    if (!hit) { h.refuse?.("I can't find that in your documents, so I won't guess."); busy = false; return; }
    const claims = hit.claims.map((c, i) => ({ n: i + 1, text: c[0], doc: doc(c[1]), page: c[2], line: c[3], source: doc(c[1]).pages[c[2]][c[3]] }));
    h.passages?.(claims); await wait(450);
    for (const c of claims) { h.claim?.(c); for (const w of c.text.split(" ")) { h.word?.(c, w + " "); await wait(55); } h.checked?.(c); await wait(160); }
    h.done?.(claims); busy = false;
  }
  return {
    docs, bank, ask, doc, esc,
    suggestions: () => bank.filter((b) => !gone.has(b.claims[0][1])).map((b) => b.q),
    remove: (id) => gone.add(id), isGone: (id) => gone.has(id),
    page: (d, p, hl) => doc(d).pages[p].map((l, i) => `<p class="ln${i === hl ? " hl" : ""}" data-line="${i}">${esc(l)}</p>`).join(""),
    /** Wire a form + input + optional suggestion container to a handler set. */
    chat(form, input, h, chips) {
      const go = (q) => { input.value = ""; ask(q, h); };
      form.addEventListener("submit", (e) => { e.preventDefault(); go(input.value); });
      if (chips) { const draw = () => { chips.innerHTML = ""; [...VL.suggestions(), "What is the CEO's salary?"].forEach((s) => { const b = document.createElement("button"); b.type = "button"; b.textContent = s; b.onclick = () => go(s); chips.append(b); }); }; draw(); this.redrawChips = draw; }
      return go;
    },
  };
})();
