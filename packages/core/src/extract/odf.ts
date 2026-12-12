// OpenDocument text, spreadsheet and presentation (odt/ods/odp). Tracked deletions, comments and hidden text are never indexed.
import { attr, checkChars, deep, emptyPage, gridToTable, kids, linesPage, pageify, parseXml, sheetPage, tagOf, unzipText, MAX_COLS, MAX_ROWS, type Extracted, type N, type NonPdfPage } from "./common.js";

type Ctx = { hiddenStyles: Set<string>; hidden: number; chars: number };
const HIDDEN_ATTR = ["text:style-name", "table:style-name", "draw:style-name"];
const isHidden = (n: N, ctx: Ctx) => {
  const t = tagOf(n);
  const yes = t === "text:hidden-text" || t === "text:hidden-paragraph" || attr(n, "text:display") === "none" || HIDDEN_ATTR.some((a) => ctx.hiddenStyles.has(attr(n, a) ?? "\0"));
  if (yes) ctx.hidden++;
  return yes;
};
const SKIP = new Set(["text:tracked-changes", "office:annotation", "office:annotation-end", "presentation:notes", "office:forms", "office:binary-data", "svg:title", "svg:desc"]);
const isPara = (t: string) => t === "text:p" || t === "text:h";

function inline(nodes: N[], ctx: Ctx): string {
  let out = "";
  for (const n of nodes) {
    const t = tagOf(n);
    if (t === "#text") out += String(n["#text"] ?? "").replace(/[\r\n]+/g, " ");
    else if (t === "text:s") out += " ".repeat(Math.min(100, Number(attr(n, "text:c") ?? 1) || 1));
    else if (t === "text:tab") out += "\t";
    else if (t === "text:line-break") out += "\n";
    else if (!SKIP.has(t) && !isHidden(n, ctx)) out += (isPara(t) ? " " : "") + inline(kids(n), ctx);
  }
  return out;
}
const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** One row's cells, honouring column repeats without ever materialising a huge repeated run. */
function cellsOf(row: N, ctx: Ctx): string[] {
  const cells: string[] = []; let col = 0;
  for (const c of kids(row)) {
    const t = tagOf(c); if (t !== "table:table-cell" && t !== "table:covered-table-cell") continue;
    const repeat = Math.max(1, Number(attr(c, "table:number-columns-repeated") ?? 1) || 1);
    const type = attr(c, "office:value-type"), date = attr(c, "office:date-value");
    // The text shown in the cell is what the reader sees; dates use the stored ISO value so day and month cannot be swapped.
    let v = type === "date" && date ? date.replace("T", " ") : clean(kids(c).filter((p) => isPara(tagOf(p))).map((p) => inline(kids(p), ctx)).join(" "));
    if (!v) v = attr(c, "office:value") ?? attr(c, "office:string-value") ?? attr(c, "office:boolean-value") ?? "";
    if (v) for (let i = 0; i < repeat && col + i < MAX_COLS; i++) { cells[col + i] = v; ctx.chars += v.length; }
    col += repeat;
    checkChars(ctx.chars);
  }
  return Array.from(cells, (x) => x ?? "");
}
function gridOf(table: N, ctx: Ctx): string[][] {
  const grid: string[][] = [];
  const walk = (nodes: N[]) => {
    for (const n of nodes) {
      const t = tagOf(n);
      if (t === "table:table-row") {
        if (grid.length > MAX_ROWS + 1) return;
        const cells = cellsOf(n, ctx); if (!cells.length) continue;   // empty rows are dropped, however often they repeat
        const repeat = Math.min(MAX_ROWS + 2 - grid.length, Math.max(1, Number(attr(n, "table:number-rows-repeated") ?? 1) || 1));
        for (let i = 0; i < repeat; i++) { grid.push(cells); ctx.chars += cells.join("").length; }
        checkChars(ctx.chars);
      } else if (t === "table:table-header-rows" || t === "table:table-row-group" || t === "table:table-rows") walk(kids(n));
    }
  };
  walk(kids(table));
  return grid;
}

function load(b: Buffer): { body: N[]; ctx: Ctx } {
  const files = unzipText(b, (n) => n === "content.xml" || n === "styles.xml");
  const content = parseXml(files["content.xml"]!);
  const hiddenStyles = new Set<string>();
  for (const tree of [content, files["styles.xml"] ? parseXml(files["styles.xml"]) : []]) {
    for (const s of deep(tree, "style:style")) {
      const hide = kids(s).some((p) => attr(p, "text:display") === "none" || (tagOf(p) === "style:table-properties" && attr(p, "table:display") === "false"));
      if (hide) hiddenStyles.add(attr(s, "style:name") ?? "");
    }
  }
  const body = deep(content, "office:body")[0]; if (!body) throw new Error("no document body");
  return { body: kids(body), ctx: { hiddenStyles, hidden: 0, chars: 0 } };
}
const hiddenWarning = (ctx: Ctx, pages: NonPdfPage[], warnings: string[]) => {
  if (!ctx.hidden) return;
  warnings.push(`${ctx.hidden} hidden element(s) were excluded`); if (pages[0]) pages[0].flags.hidden_text_excluded_runs = ctx.hidden;
};

export function extractOdt(b: Buffer): Extracted {
  const { body, ctx } = load(b);
  const paras: string[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = []; let chars = 0;
  const walk = (nodes: N[], list: boolean) => {
    for (const n of nodes) {
      const t = tagOf(n);
      if (t === "#text" || SKIP.has(t) || isHidden(n, ctx)) continue;
      if (isPara(t)) {
        let s = clean(inline(kids(n), ctx)); if (!s) continue;
        if (t === "text:h") s = `${"#".repeat(Math.min(6, Math.max(1, Number(attr(n, "text:outline-level") ?? 1) || 1)))} ${s}`; else if (list) s = `• ${s}`;
        paras.push(s); chars += s.length; checkChars(chars);
      } else if (t === "table:table") {
        const grid = gridOf(n, ctx); const page = Math.max(1, Math.ceil(chars / 2500));
        if (grid.length >= 2) tables.push({ page_start: page, page_end: page, caption: paras[paras.length - 1] && paras[paras.length - 1]!.length < 100 ? paras[paras.length - 1] : undefined, header: grid[0]!, rows: grid.slice(1, MAX_ROWS + 1), bbox: null, confidence: 1 });
        else if (grid.length) paras.push(grid[0]!.join(" | "));
      } else walk(kids(n), list || t === "text:list");
    }
  };
  walk(body, false);
  const pages = pageify(paras); if (!pages.length) pages.push(emptyPage());
  hiddenWarning(ctx, pages, warnings);
  return { pages, tables, warnings };
}

export function extractOds(b: Buffer): Extracted {
  const { body, ctx } = load(b);
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = [];
  deep(body, "table:table").forEach((table, i) => {
    const name = attr(table, "table:name") ?? `Sheet ${i + 1}`;
    const hidden = attr(table, "table:display") === "false" || ctx.hiddenStyles.has(attr(table, "table:style-name") ?? "\0");
    const tb = gridToTable(name, gridOf(table, ctx), i + 1, warnings); if (!tb) return;
    tables.push(tb); pages.push(sheetPage(i + 1, name, tb, hidden));
  });
  return { pages: pages.length ? pages : [emptyPage()], tables, warnings };
}

export function extractOdp(b: Buffer): Extracted {
  const { body, ctx } = load(b);
  const pages: NonPdfPage[] = []; const tables: Extracted["tables"] = []; const warnings: string[] = [];
  const paragraphs = (nodes: N[], lines: string[], idx: number) => {
    for (const n of nodes) {
      const t = tagOf(n);
      if (t === "#text" || SKIP.has(t) || isHidden(n, ctx)) continue;
      if (isPara(t)) { const s = clean(inline(kids(n), ctx)); if (s) { lines.push(s); ctx.chars += s.length; checkChars(ctx.chars); } continue; }
      if (t === "table:table") {
        const grid = gridOf(n, ctx);
        if (grid.length >= 2) { tables.push({ page_start: idx, page_end: idx, caption: `Slide ${idx} table`, header: grid[0]!, rows: grid.slice(1, MAX_ROWS + 1), bbox: null, confidence: 1 }); continue; }
      }
      paragraphs(kids(n), lines, idx);
    }
  };
  deep(body, "draw:page").forEach((slide, i) => {
    const lines = [`Slide ${i + 1}`]; paragraphs(kids(slide), lines, i + 1);
    const notes: string[] = []; for (const n of deep(kids(slide), "presentation:notes")) paragraphs(kids(n), notes, i + 1);
    const spoken = notes.filter((s) => !/^\d+$/.test(s)); if (spoken.length) lines.push("Speaker notes: " + spoken.join(" "));
    pages.push(linesPage(i + 1, lines.join("\n")));
  });
  if (!pages.length) pages.push(emptyPage());
  hiddenWarning(ctx, pages, warnings);
  return { pages, tables, warnings };
}
