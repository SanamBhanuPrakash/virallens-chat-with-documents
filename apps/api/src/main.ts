import * as core from "@virallens/core";
import { app } from "./app.js";

const c = core.config();
const server = app.listen(c.PORT, "0.0.0.0", () => console.log(JSON.stringify({ level: "info", msg: "api listening", port: c.PORT })));
let workerAbort: AbortController | undefined;
if (c.ENABLE_EMBEDDED_WORKER) { workerAbort = new AbortController(); core.runWorkerLoop(`embedded-${process.pid}`, workerAbort.signal, { maxIdleMs: Number(process.env.WORKER_MAX_IDLE_MS ?? 15 * 60_000) }).catch((e) => console.error("embedded worker crashed", e)); }
setInterval(() => core.purgeExpiredTickets().catch(() => {}), 10 * 60_000).unref();
const shutdown = () => { workerAbort?.abort(); server.close(() => core.closePool().finally(() => process.exit(0))); setTimeout(() => process.exit(0), 20_000).unref(); };
process.on("SIGTERM", shutdown); process.on("SIGINT", shutdown);
