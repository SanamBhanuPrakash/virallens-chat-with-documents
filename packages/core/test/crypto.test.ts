import { describe, it, expect, beforeAll } from "vitest";
import { randomBytes } from "node:crypto";
import { newDek, wrapDek, unwrapDek, sealObject, openObject, isSealed, encryptionEnabled, generateMasterKey, totpAt, verifyTotp, b32encode, b32decode, newRecoveryCodes, hashRecovery, sealSecret, openSecret } from "../src/crypto.js";

describe("envelope encryption", () => {
  beforeAll(() => { process.env.APP_MASTER_KEY = generateMasterKey(); delete process.env.APP_MASTER_KEY_PREV; });
  it("round-trips and the ciphertext reveals nothing", () => {
    expect(encryptionEnabled()).toBe(true);
    const dek = newDek(), plain = Buffer.from("Quarterly revenue: 48,200 EUR — confidential");
    const sealed = sealObject(dek, "docs/a/b/c", plain);
    expect(isSealed(sealed)).toBe(true);
    expect(sealed.includes(Buffer.from("48,200"))).toBe(false);
    expect(openObject(dek, "docs/a/b/c", sealed).equals(plain)).toBe(true);
  });
  it("is bound to its object key (a ciphertext cannot be swapped between objects)", () => {
    const dek = newDek(), s = sealObject(dek, "docs/a/b/c", Buffer.from("x"));
    expect(() => openObject(dek, "docs/a/b/OTHER", s)).toThrow();
  });
  it("detects tampering", () => {
    const dek = newDek(), s = sealObject(dek, "k", Buffer.from("hello world")); s[s.length - 1] ^= 1;
    expect(() => openObject(dek, "k", s)).toThrow();
  });
  it("uses a fresh IV every time", () => {
    const dek = newDek(); expect(sealObject(dek, "k", Buffer.from("a")).equals(sealObject(dek, "k", Buffer.from("a")))).toBe(false);
  });
  it("wrapped key unwraps; destroying/losing the master key makes it unrecoverable (crypto-shredding)", () => {
    const dek = newDek(), { wrapped } = wrapDek(dek);
    expect(unwrapDek(wrapped).equals(dek)).toBe(true);
    const old = process.env.APP_MASTER_KEY; process.env.APP_MASTER_KEY = generateMasterKey();
    expect(() => unwrapDek(wrapped)).toThrow();
    process.env.APP_MASTER_KEY_PREV = old;           // rotation: old key still unwraps old data
    expect(unwrapDek(wrapped).equals(dek)).toBe(true);
    const { wrapped: w2 } = wrapDek(dek); delete process.env.APP_MASTER_KEY_PREV;
    expect(unwrapDek(w2).equals(dek)).toBe(true);    // new objects use the new key
  });
  it("seals small secrets", () => { const s = sealSecret(Buffer.from("seed")); expect(openSecret(s).toString()).toBe("seed"); });
});

describe("TOTP (RFC 6238)", () => {
  const secret = Buffer.from("12345678901234567890");
  it("matches the RFC 6238 SHA-1 test vectors (last 6 digits)", () => {
    expect(totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
    expect(totpAt(secret, Math.floor(20000000000 / 30))).toBe("353130");
  });
  it("accepts ±1 step, rejects far codes and replays", () => {
    const now = 1_700_000_000_000, step = Math.floor(now / 30000);
    expect(verifyTotp(secret, totpAt(secret, step), now)).toBe(step);
    expect(verifyTotp(secret, totpAt(secret, step - 1), now)).toBe(step - 1);
    expect(verifyTotp(secret, totpAt(secret, step - 5), now)).toBeNull();
    expect(verifyTotp(secret, totpAt(secret, step), now, step)).toBeNull();   // replay of an already-used step
    expect(verifyTotp(secret, "12345", now)).toBeNull();
  });
  it("base32 round-trips; recovery codes hash stably", () => {
    const b = randomBytes(20); expect(b32decode(b32encode(b)).equals(b)).toBe(true);
    const [c] = newRecoveryCodes(1); expect(hashRecovery(c!).equals(hashRecovery(c!.toUpperCase()))).toBe(true);
  });
});
