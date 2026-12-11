// Prints the exact origin browsers will use for presigned uploads/downloads, to paste into NEXT_PUBLIC_S3_ORIGIN (Vercel) so the CSP matches.
import { browserStorageOrigin } from "../storage.js";
console.log(await browserStorageOrigin());
