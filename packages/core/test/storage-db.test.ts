import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHash, randomBytes, randomUUID } from "node:crypto";

process.env.STORAGE_DRIVER = "database";                       // set before the config is first read
process.env.APP_MASTER_KEY ||= randomBytes(32).toString("base64");
const store = await import("../src/storage.js");
const { readUpload, signUpload } = await import("../src/storage-db.js");
const { closePool } = await import("../src/db/index.js");

const prefix = `staging/test-${randomUUID()}/`;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
afterAll(async () => { for (const k of await store.listPrefix(prefix)) await store.purgeKey(k); for (const k of await store.listPrefix(prefix.replace("staging/", "docs/"))) await store.purgeKey(k); await closePool(); });

describe("database storage driver (no object-storage account needed)", () => {
  const body = Buffer.from("quarterly figures: 48,200");
  const tokenFrom = (url: string) => url.split("/v1/uploads/")[1]!;

  it("accepts exactly the bytes that were signed for, then head/get/copy/purge work", async () => {
    const key = `${prefix}a`, signed = await store.presignPut(key, body.length, "text/plain", sha(body));
    expect(signed.url).toMatch(/^https?:\/\/.+\/v1\/uploads\//);
    expect(signed.headers["x-amz-checksum-sha256"]).toBe(createHash("sha256").update(body).digest("base64"));
    expect(await store.acceptUpload(tokenFrom(signed.url), body)).toBe("ok");
    expect(await store.head(key)).toEqual({ size: body.length });
    expect((await store.getBytes(key)).equals(body)).toBe(true);
    const copy = key.replace("staging/", "docs/");
    await store.copy(key, copy); expect((await store.getBytes(copy)).equals(body)).toBe(true);
    expect(await store.purgeKey(key)).toBe(true); expect(await store.head(key)).toBeNull();
    await expect(store.getBytes(key)).rejects.toThrow(/not found/);
  });
  it("refuses other content, a longer file, a forged or expired token, and keys outside staging", async () => {
    const key = `${prefix}b`, t = tokenFrom((await store.presignPut(key, body.length, "text/plain", sha(body))).url);
    expect(await store.acceptUpload(t, Buffer.from("x".repeat(body.length)))).toBe("mismatch");
    expect(await store.acceptUpload(t, Buffer.concat([body, Buffer.from("!")]))).toBe("mismatch");
    expect(await store.acceptUpload(t.slice(0, -2) + (t.endsWith("aa") ? "bb" : "aa"), body)).toBe("denied");
    const [payload] = t.split(".");
    const moved = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, "base64url").toString()), k: `${prefix}elsewhere` })).toString("base64url");
    expect(await store.acceptUpload(`${moved}.${t.split(".")[1]}`, body)).toBe("denied");
    expect(readUpload(signUpload({ k: key, s: 1, h: "0", t: "text/plain", e: Date.now() - 1 }))).toBeNull();
    expect(readUpload(signUpload({ k: "docs/w/d/v", s: 1, h: "0", t: "text/plain", e: Date.now() + 60_000 }))).toBeNull();
    expect(await store.head(key)).toBeNull();
  });
});
