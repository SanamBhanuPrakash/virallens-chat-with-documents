#!/usr/bin/env node
// `pnpm run doctor` (not `pnpm doctor`, which is a pnpm built-in): checks a ViralLens setup and prints a fix for every problem. Read-only: it starts, stops and changes nothing.
// It never prints a value from .env (nor a driver's error text, which can quote hosts and user names): only key names and error codes.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as util from "node:util";

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
let failures = 0, warnings = 0;
const section = (name) => console.log(`\n${name}`);
const ok = (msg) => console.log(`  ok    ${msg}`);
const note = (level, msg, fix) => console.log(`  ${level}  ${msg}\n        Fix: ${fix}`);
const warn = (msg, fix) => { warnings++; note("WARN", msg, fix); };
const fail = (msg, fix) => { failures++; note("FAIL", msg, fix); };
const reason = (e) => String(e?.code ?? e?.cause?.code ?? e?.name ?? "unknown error");

// ── Environment: the same precedence as `--env-file` (a variable already set in the shell wins over the file) ──
function parseEnv(text) {
  if (util.parseEnv) return util.parseEnv(text);
  return Object.fromEntries([...text.matchAll(/^\s*([A-Z0-9_]+)\s*=(.*)$/gm)].map((m) => [m[1], m[2].trim().replace(/^(["'])(.*)\1$/, "$2")]));
}
const hasEnvFile = existsSync(at(".env"));
const env = { ...(hasEnvFile ? parseEnv(readFileSync(at(".env"), "utf8")) : {}), ...process.env };
const set = (k) => !!env[k]?.trim();

/** host and port of a configured URL, or null if it cannot be read. */
function target(value, fallbackPort) {
  try { const u = new URL(value); const host = u.hostname.replace(/^\[|\]$/g, ""); return { port: Number(u.port || fallbackPort), local: ["localhost", "127.0.0.1", "::1", "0.0.0.0"].includes(host) }; }
  catch { return null; }
}
const db = target(env.DATABASE_APP_URL, 5432) ?? { port: 54329, local: true };
const s3 = target(env.S3_INTERNAL_ENDPOINT, 443) ?? { port: 9000, local: true };
const apiPort = Number(env.PORT) || 4000;

const probe = (host, port) => new Promise((resolve) => {
  const s = connect({ host, port });
  const done = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(1500, () => done(false)); s.once("connect", () => done(true)); s.once("error", () => done(false));
});
const listening = async (port) => (await Promise.all([probe("127.0.0.1", port), probe("::1", port)])).some(Boolean);
const open = { db: db.local && (await listening(db.port)), s3: s3.local && (await listening(s3.port)), api: await listening(apiPort), web: await listening(3000) };

// ── Tools ──
section("Tools");
const major = Number(process.versions.node.split(".")[0]);
if (major >= 22) ok(`Node ${process.versions.node}`);
else fail(`Node ${process.versions.node} is too old; 22 or newer is required`, "install Node 22 LTS or newer from https://nodejs.org");

const docker = spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], { encoding: "utf8", timeout: 15_000 });
if (docker.status === 0) ok(`Docker engine ${docker.stdout.trim()}`);
else {
  // Docker only matters here if something local is supposed to be running in it and is not.
  const needed = (db.local && !open.db) || (s3.local && !open.s3);
  const [what, fix] = docker.error?.code === "ENOENT" ? ["Docker is not installed (or not on PATH)", "install Docker Desktop, then run: docker compose up -d"] : ["the Docker engine is not responding", "start Docker Desktop (or the Docker daemon), then run: docker compose up -d"];
  (needed ? fail : warn)(what, fix);
}

// ── Configuration ──
section("Configuration (.env)");
if (hasEnvFile) ok(".env exists");
else fail(".env is missing", "copy .env.example to .env (or run: node scripts/start.mjs, which creates one with fresh local secrets)");
const required = ["DATABASE_APP_URL", "S3_INTERNAL_ENDPOINT", "S3_PUBLIC_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY", "PROXY_SECRET"];
const missing = required.filter((k) => !set(k));
if (!set("DATABASE_OWNER_URL") && !set("DATABASE_ADMIN_URL")) missing.push("DATABASE_OWNER_URL");
if (missing.length) fail(`missing: ${missing.join(", ")}`, "add these keys to .env (.env.example has local defaults for each)");
else ok("all required keys are present");
if (set("PROXY_SECRET") && env.PROXY_SECRET.length < 24) fail("PROXY_SECRET is shorter than 24 characters; the API will refuse to start", "set a random value of 32 characters or more");

const KEY_FOR = { groq: "GROQ_API_KEY", gemini: "GEMINI_API_KEY", openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY" };
const needs = new Map();
for (const setting of ["LLM_PROVIDER", "LLM_FALLBACK", "EMBEDDING_PROVIDER", "OCR_PROVIDER"]) {
  const key = KEY_FOR[env[setting]];
  if (key && !set(key)) needs.set(key, [...(needs.get(key) ?? []), setting]);
}
for (const [key, settings] of needs) fail(`${key} is missing but ${settings.join(" and ")} needs it`, `add ${key} to .env, or change ${settings.join(" and ")}`);
if (!needs.size) ok("every configured AI provider has its key");

const badKey = ["APP_MASTER_KEY", "APP_MASTER_KEY_PREV"].filter((k) => set(k) && Buffer.from(env[k].trim(), "base64").length !== 32);
const generate = `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`;
if (badKey.length) fail(`${badKey.join(", ")} is not 32 bytes of base64`, `generate one with: ${generate}  (changing a key that already encrypted files makes them unreadable)`);
else if (!set("APP_MASTER_KEY")) warn("APP_MASTER_KEY is not set: files are stored unencrypted and two-factor sign-in is unavailable", `generate one with: ${generate}`);

// ── Ports ──
section("Ports");
for (const [name, t, isOpen, fallback] of [["Postgres", db, open.db, 54329], ["Object storage", s3, open.s3, 9000]]) {
  if (!t.local) ok(`${name} is remote, so local port ${fallback} is not needed`);
  else if (isOpen) ok(`${name} is listening on port ${t.port}`);
  else fail(`${name}: nothing is listening on port ${t.port}`, "docker compose up -d");
}
const get = async (url, ms) => { const r = await fetch(url, { signal: AbortSignal.timeout(ms), redirect: "manual" }); return { status: r.status, body: await r.json().catch(() => null) }; };

if (!open.api) warn(`API: nothing is listening on port ${apiPort}`, "pnpm dev (or only the API: pnpm dev:api; if it is already running, read its log for a startup error)");
else {
  try {
    const r = await get(`http://localhost:${apiPort}/healthz`, 5000);
    if (r.body?.ok === true) ok(`API is answering on port ${apiPort}`);
    else fail(`port ${apiPort} is used by something that is not the ViralLens API`, "stop that program, or set PORT (and API_ORIGIN) to a free port");
  } catch (e) { fail(`port ${apiPort} is open but does not answer (${reason(e)})`, "check the API log; restart pnpm dev:api if it is stuck"); }
}

// Asking the web app who is signed in exercises the whole path: Next.js proxy, shared secret, API.
if (!open.web) warn("Web: nothing is listening on port 3000", "pnpm dev (or only the web app: pnpm dev:web)");
else {
  try {
    const r = await get("http://localhost:3000/api/v1/auth/me", 30_000), code = r.body?.error?.code;
    if (r.status === 401 && code === "unauthenticated") ok("web app is answering on port 3000 and its proxy reaches the API");
    else if (r.status === 403 && code === "forbidden") fail("the web app's requests are refused by the API: PROXY_SECRET differs between them", "give both the same PROXY_SECRET, then restart pnpm dev");
    else if (r.status === 502 && code === "upstream_unreachable") fail("the web app is up but cannot reach the API", "start the API (pnpm dev:api) and check that API_ORIGIN points at it");
    else fail(`port 3000 answered unexpectedly (HTTP ${r.status}): another program, or the API behind it is failing`, "check the web and API logs; stop any other program using port 3000");
  } catch (e) { warn(`port 3000 is open but did not answer (${reason(e)}); a first compile can be slow`, "run pnpm run doctor again in a minute; if it persists, check the web log"); }
}

// ── Database and storage, through the same drivers and credentials the app uses ──
const load = async (name) => {
  try { return await import(pathToFileURL(createRequire(at("packages/core/package.json")).resolve(name)).href); } catch { return null; }
};
const pg = await load("pg"), aws = await load("@aws-sdk/client-s3");

section("Database");
if (!pg) fail("dependencies are not installed", "pnpm install");
else if (!set("DATABASE_APP_URL")) fail("cannot check: DATABASE_APP_URL is not set", "add it to .env");
else {
  let client;
  try {
    client = new (pg.default ?? pg).Client({ connectionString: env.DATABASE_APP_URL, connectionTimeoutMillis: 5000, query_timeout: 5000 });
    client.on("error", () => {});
    await client.connect();
    const applied = new Set((await client.query("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    const files = readdirSync(at("packages/core/migrations")).filter((f) => f.endsWith(".sql")).sort();
    const pending = files.filter((f) => !applied.has(f)), unknown = [...applied].filter((v) => !files.includes(v));
    if (pending.length) fail(`migrations not applied: ${pending.join(", ")}`, "pnpm migrate");
    else ok(`connected; all ${files.length} migrations are applied`);
    if (unknown.length) warn(`the database has ${unknown.length} migration(s) this checkout does not know`, "update the code (git pull) before running it against this database");
  } catch (e) {
    const code = reason(e);
    if (code === "42P01" || code === "42501") fail(`the schema is not set up (${code})`, "pnpm migrate");
    else if (code === "28P01" || code === "28000") fail(`the database refused the application role (${code})`, "make APP_DB_PASSWORD match the password in DATABASE_APP_URL, then run: pnpm migrate");
    else if (code === "3D000") fail(`the database named in DATABASE_APP_URL does not exist (${code})`, "docker compose up -d, then: pnpm migrate");
    else fail(`cannot connect to the database (${code})`, "start it (docker compose up -d) and check DATABASE_APP_URL");
  } finally { await client?.end().catch(() => {}); }
}

section("Object storage");
const storageKeys = ["S3_INTERNAL_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter((k) => !set(k));
if (!aws) fail("dependencies are not installed", "pnpm install");
else if (storageKeys.length) fail(`cannot check: ${storageKeys.join(", ")} not set`, "add them to .env");
else {
  let client;
  try {
    client = new aws.S3Client({ region: env.S3_REGION || "auto", endpoint: env.S3_INTERNAL_ENDPOINT, forcePathStyle: env.S3_FORCE_PATH_STYLE === "true", maxAttempts: 1, credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY } });
    await client.send(new aws.HeadBucketCommand({ Bucket: env.S3_BUCKET }), { abortSignal: AbortSignal.timeout(8000) });
    ok("the bucket is reachable with the configured credentials");
  } catch (e) {
    const status = e?.$metadata?.httpStatusCode;
    if (status === 404) fail("the bucket named in S3_BUCKET does not exist", "pnpm init:storage");
    else if (status === 401 || status === 403) fail("storage refused the credentials", "check S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, and that they may access S3_BUCKET");
    else fail(`cannot reach object storage (${status ? `HTTP ${status}` : reason(e)})`, "start it (docker compose up -d) and check S3_INTERNAL_ENDPOINT");
  } finally { client?.destroy(); }
}

console.log(failures ? `\n${failures} problem(s), ${warnings} warning(s). Fix the FAIL lines from the top down.` : `\nReady${warnings ? `, with ${warnings} warning(s)` : ""}.`);
process.exitCode = failures ? 1 : 0;
