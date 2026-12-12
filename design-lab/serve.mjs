// Tiny static server for the design lab (127.0.0.1 only, no dependencies).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(fileURLToPath(import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png" };
const port = Number(process.env.PORT ?? 5177);
createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
    const file = normalize(join(root, p)); if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
    const body = await readFile(file); res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
  } catch { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); }
}).on("error", (e) => {
  // Double-clicking the .bat twice is normal: say so plainly instead of printing a crash.
  if (e.code === "EADDRINUSE") { console.log(`The design server is already running: http://localhost:${port}/v5/  (you can close this window)`); process.exit(0); }
  console.error(e.message); process.exit(1);
}).listen(port, "127.0.0.1", () => console.log(`ViralLens designs: http://localhost:${port}/v5/  Ctrl+C to stop`));
