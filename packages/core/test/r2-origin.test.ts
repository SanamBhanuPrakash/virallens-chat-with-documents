import { describe, expect, it } from "vitest";

// Cloudflare R2 shape: https://<account>.r2.cloudflarestorage.com, region "auto". The S3 client is created lazily from config, and each
// test file gets its own module registry, so the addressing mode is fixed here BEFORE the first import.
process.env.S3_INTERNAL_ENDPOINT = "https://acct123.r2.cloudflarestorage.com";
process.env.S3_PUBLIC_ENDPOINT = "https://acct123.r2.cloudflarestorage.com";
process.env.S3_REGION = "auto";
process.env.S3_BUCKET = "virallens-docs";
process.env.S3_ACCESS_KEY_ID = "test";
process.env.S3_SECRET_ACCESS_KEY = "test-secret";
process.env.S3_FORCE_PATH_STYLE = "false";   // virtual-hosted style

const store = await import("../src/storage.js");

describe("browser-visible R2 origin (virtual-hosted style, S3_FORCE_PATH_STYLE=false)", () => {
  it("presigned URLs use a BUCKET subdomain, so the CSP origin must be https://<bucket>.<account>.r2.cloudflarestorage.com", async () => {
    expect(await store.browserStorageOrigin()).toBe("https://virallens-docs.acct123.r2.cloudflarestorage.com");
  });
  it("the PUT URL has the same origin as the GET URL, and the checksum is a signed header (not hoisted into the query)", async () => {
    const put = await store.presignPut("staging/x", 10, "application/pdf", "a".repeat(64), 60);
    const url = new URL(put.url);
    expect(url.origin).toBe("https://virallens-docs.acct123.r2.cloudflarestorage.com");
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("x-amz-checksum-sha256");
    expect(put.headers["x-amz-checksum-sha256"]).toBeTruthy();
    expect(url.searchParams.has("x-amz-sdk-checksum-algorithm")).toBe(false);   // R2 rejects this on some operations
  });
});
