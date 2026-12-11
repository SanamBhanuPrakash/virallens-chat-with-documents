import http from "node:http";
import * as core from "@virallens/core";

const id = `worker-${process.pid}`;
const ac = new AbortController();
// Minimal liveness endpoint (Render background workers don't need it; harmless for single-service deploys & local checks).
const port = Number(process.env.WORKER_HEALTH_PORT ?? 0);
if (port) http.createServer((_q, r) => { r.end("ok"); }).listen(port, "0.0.0.0");
const stop = () => { console.log(JSON.stringify({ level: "info", msg: "worker shutting down: no new claims" })); ac.abort(); };
process.on("SIGTERM", stop); process.on("SIGINT", stop);
console.log(JSON.stringify({ level: "info", msg: "worker started", id }));
core.runWorkerLoop(id, ac.signal).then(() => core.closePool()).then(() => process.exit(0));
