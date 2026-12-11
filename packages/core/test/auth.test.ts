import { describe, expect, it } from "vitest";
import { scryptSync, randomBytes } from "node:crypto";
import { Semaphore, hashPassword, verifyPassword, SCRYPT_DEFAULT } from "../src/auth.js";

const legacy = (N: number, r: number, p: number, pw: string) => {
  const salt = randomBytes(16);
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${scryptSync(pw, salt, 32, { N, r, p, maxmem: 256 << 20 }).toString("base64")}`;
};

describe("password hashing", () => {
  it("new hashes use the OWASP N=2^15,r=8,p=3 set and record their parameters", async () => {
    const h = await hashPassword("correct horse battery");
    expect(h.startsWith(`scrypt$${SCRYPT_DEFAULT.N}$8$3$`)).toBe(true);
    expect(await verifyPassword("correct horse battery", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });
  it("EXISTING hashes with other parameters still verify (N=2^14 and the previous default N=2^17,p=1)", async () => {
    expect(await verifyPassword("pw-one", legacy(16384, 8, 1, "pw-one"))).toBe(true);
    expect(await verifyPassword("pw-two", legacy(131072, 8, 1, "pw-two"))).toBe(true);
    expect(await verifyPassword("nope", legacy(131072, 8, 1, "pw-two"))).toBe(false);
  });
  it("refuses crafted stored parameters instead of allocating gigabytes", async () => {
    for (const bad of ["scrypt$1073741824$8$1$AAAA$AAAA", "scrypt$32768$8$99$AAAA$AAAA", "scrypt$30000$8$3$AAAA$AAAA", "bcrypt$x", "scrypt$32768$8$3$AAAA"]) {
      expect(await verifyPassword("x", bad)).toBe(false);
    }
  });
  it("measured: one hash (informational, printed)", async () => {
    const t0 = performance.now();
    await hashPassword("benchmark-password");
    const ms = performance.now() - t0;
    console.log(`single scrypt hash N=${SCRYPT_DEFAULT.N} r=${SCRYPT_DEFAULT.r} p=${SCRYPT_DEFAULT.p}: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(5000);
  });
});

describe("Semaphore", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  it("never exceeds max concurrency and is FIFO", async () => {
    const s = new Semaphore(2, 50);
    let cur = 0, peak = 0;
    const order: number[] = [];
    await Promise.all(Array.from({ length: 8 }, (_, i) => s.run(async () => { order.push(i); cur++; peak = Math.max(peak, cur); await sleep(10); cur--; })));
    expect(peak).toBe(2);
    expect(order).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(s.running).toBe(0);
    expect(s.waiting).toBe(0);
  });
  it("refuses (does not queue forever) when the queue is full, and recovers", async () => {
    const s = new Semaphore(1, 2);
    let open!: () => void;
    const gate = new Promise<void>((resolve) => { open = resolve; });
    const a = s.run(() => gate), b = s.run(async () => 1), c = s.run(async () => 2);
    await expect(s.run(async () => 3)).rejects.toMatchObject({ code: "auth_busy" });
    open();
    await Promise.all([a, b, c]);
    expect(await s.run(async () => "ok")).toBe("ok");
  });
  it("releases the slot when the task throws", async () => {
    const s = new Semaphore(1, 4);
    await expect(s.run(async () => { throw new Error("boom"); })).rejects.toThrow("boom");
    const queued = s.run(async () => { throw new Error("boom2"); });
    const after = s.run(async () => "fine");
    await expect(queued).rejects.toThrow("boom2");
    expect(await after).toBe("fine");
    expect(s.running).toBe(0);
  });
});
