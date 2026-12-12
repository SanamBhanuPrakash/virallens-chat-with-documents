#!/usr/bin/env node
// One command that starts everything: `node scripts/start.mjs` (Windows: double-click start.bat).
// Creates .env on first run (keyless development mode, fresh random secrets), installs, starts Postgres + S3, migrates, runs the app.
import { spawnSync, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const die = (m) => { console.error(`\n  ${m}\n`); process.exit(1); };
const ok = (cmd) => spawnSync(cmd, { shell: true, stdio: "ignore" }).status === 0;
const run = (label, cmd) => { console.log(`\n▸ ${label}`); if (spawnSync(cmd, { shell: true, stdio: "inherit" }).status !== 0) die(`Failed: ${label} (${cmd})`); };

if (Number(process.versions.node.split(".")[0]) < 22) die(`Node 22 or newer is required (you have ${process.version}).`);
if (!ok("docker info")) die("Docker is not running. Start Docker Desktop (or the Docker daemon) and run this again.");
const pnpm = ok("pnpm --version") ? "pnpm" : "npx --yes pnpm@10.34.10";

if (!existsSync(".env")) {
  const secret = () => randomBytes(32).toString("base64url");
  let env = readFileSync(".env.example", "utf8");
  env = env.replace(/^PROXY_SECRET=.*$/m, () => `PROXY_SECRET=${secret()}`).replace(/^APP_MASTER_KEY=.*$/m, () => `APP_MASTER_KEY=${randomBytes(32).toString("base64")}`);
  writeFileSync(".env", env);
  console.log("▸ Created .env with fresh local secrets");
}
run("Installing dependencies", `${pnpm} install`);
run("Starting Postgres and object storage", "docker compose up -d --wait");
run("Applying database migrations", `${pnpm} run migrate`);
run("Preparing the storage bucket", `${pnpm} run init:storage`);

if (!/^(GROQ|GEMINI)_API_KEY=\S+/m.test(readFileSync(".env", "utf8")))
  console.log("\n  No AI keys in .env: running the clearly labelled development mode (extractive test model, keyword search).\n  For real answers set GROQ_API_KEY and GEMINI_API_KEY, LLM_PROVIDER=groq, EMBEDDING_PROVIDER=gemini, OCR_PROVIDER=gemini.");
console.log("\n▸ Starting ViralLens → http://localhost:3000  (Ctrl+C to stop)\n");
spawn(`${pnpm} run dev`, { shell: true, stdio: "inherit" }).on("exit", (c) => process.exit(c ?? 0));
