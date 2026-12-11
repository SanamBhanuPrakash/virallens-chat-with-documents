import { ensureBucket } from "../storage.js";
import { config } from "../config.js";
const origins = [config().WEB_ORIGIN];
await ensureBucket(origins);
console.log(`bucket ready: ${config().S3_BUCKET} (CORS: ${origins.join(", ")})`);
