import { describe, expect, it } from "vitest";

process.env.S3_INTERNAL_ENDPOINT = "https://acct123.r2.cloudflarestorage.com";
process.env.S3_PUBLIC_ENDPOINT = "https://acct123.r2.cloudflarestorage.com";
process.env.S3_REGION = "auto";
process.env.S3_BUCKET = "virallens-docs";
process.env.S3_ACCESS_KEY_ID = "test";
process.env.S3_SECRET_ACCESS_KEY = "test-secret";
process.env.S3_FORCE_PATH_STYLE = "true";    // path style: single, account-level origin

const store = await import("../src/storage.js");

describe("browser-visible R2 origin (path style, S3_FORCE_PATH_STYLE=true)", () => {
  it("presigned URLs use the account endpoint with the bucket in the PATH, so one CSP origin covers PUT, GET and thumbnails", async () => {
    expect(await store.browserStorageOrigin()).toBe("https://acct123.r2.cloudflarestorage.com");
    const get = new URL(await store.presignGet("docs/a/b/c.thumb.png", 60));
    expect(get.origin).toBe("https://acct123.r2.cloudflarestorage.com");
    expect(get.pathname.startsWith("/virallens-docs/")).toBe(true);
  });
});
