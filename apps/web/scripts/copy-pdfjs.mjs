// Serve pdf.js as static, unbundled assets (webpack mangles its ESM bundle). Pinned by package.json.
import { cpSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
const root = dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
mkdirSync("public/pdfjs", { recursive: true });
for (const f of ["pdf.min.mjs", "pdf.worker.min.mjs"]) cpSync(join(root, "build", f), join("public/pdfjs", f));
console.log("pdfjs assets copied");
