// Image decoding for OCR, isolated in a short-lived child process. A native decoder that crashes on a hostile file then costs one
// document, not the worker: @napi-rs/canvas 0.1.x (still needed by pdfjs) segfaults on many malformed PNG/JPEG/BMP files.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const MAX_DECODED_PIXELS = 40_000_000;
const TIMEOUT_MS = 30_000, MAX_OUTPUT = 40 * 1024 * 1024;

/** Largest size any AVIF image property declares, or null when the file declares none. */
export function avifSize(b: Buffer): { width: number; height: number } | null {
  let best: { width: number; height: number } | null = null;
  for (let at = b.indexOf("ispe"), n = 0; at >= 0 && at + 16 <= b.length && n < 1000; at = b.indexOf("ispe", at + 4), n++) {
    const width = b.readUInt32BE(at + 8), height = b.readUInt32BE(at + 12);
    if (!best || width * height > best.width * best.height) best = { width, height };
  }
  return best;
}
export const isAvif = (b: Buffer) => b.length > 16 && b.toString("latin1", 4, 8) === "ftyp" && /avi[fs]/.test(b.toString("latin1", 8, Math.min(b.length, Math.max(16, b.readUInt32BE(0)), 64)));

const failed = (code: "corrupt" | "too_large", msg: string) => Object.assign(new Error(msg), { extractCode: code });

/** → a PNG of at most 2000 px for OCR and a thumbnail of at most 300 px. Rejects (never crashes the caller) on anything undecodable. */
export function decodeImage(bytes: Buffer, signal?: AbortSignal): Promise<{ png: Buffer; thumb: Buffer }> {
  return new Promise((resolve, reject) => {
    const size = isAvif(bytes) ? avifSize(bytes) : undefined;
    if (size === null || (size && size.width * size.height > MAX_DECODED_PIXELS)) return reject(failed("too_large", `This image is larger than ${MAX_DECODED_PIXELS / 1e6} megapixels`));
    // no secrets in the decoder's environment
    const env: NodeJS.ProcessEnv = {}; for (const k of ["PATH", "SystemRoot", "TEMP", "TMP", "LD_LIBRARY_PATH"]) if (process.env[k]) env[k] = process.env[k];
    const child = spawn(process.execPath, [fileURLToPath(new URL("./image-child.cjs", import.meta.url)), String(MAX_DECODED_PIXELS)], { env, stdio: ["pipe", "pipe", "ignore"], signal, timeout: TIMEOUT_MS, killSignal: "SIGKILL", windowsHide: true });
    const chunks: Buffer[] = []; let total = 0;
    child.stdout.on("data", (d: Buffer) => { total += d.length; if (total > MAX_OUTPUT) child.kill("SIGKILL"); else chunks.push(d); });
    child.on("error", reject);
    child.on("close", (code) => {
      const out = Buffer.concat(chunks);
      if (code !== 0 || out.length < 4) return reject(failed("corrupt", "This image could not be opened"));
      const n = out.readUInt32BE(0); if (n + 4 > out.length) return reject(failed("corrupt", "This image could not be opened"));
      resolve({ png: out.subarray(4, 4 + n), thumb: out.subarray(4 + n) });
    });
    child.stdin.on("error", () => {});   // the child may die before reading everything; "close" reports it
    child.stdin.end(bytes);
  });
}
