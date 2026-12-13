import { describe, expect, it } from "vitest";
import { resolveBearState, SLOW_WAKE_MS } from "../src/lib/authMotion";

describe("auth bear state machine", () => {
  it("uses a 2.8 s threshold before surfacing the waking banner", () => {
    expect(SLOW_WAKE_MS).toBeGreaterThanOrEqual(2000);
    expect(SLOW_WAKE_MS).toBeLessThanOrEqual(4000);
  });

  it("prioritizes waking over wrong and password visibility", () => {
    expect(resolveBearState({ waking: true, wrong: true, pwFocused: true, pwVisible: false })).toBe("waking");
  });

  it("shows wrong ahead of password focus until cleared", () => {
    expect(resolveBearState({ waking: false, wrong: true, pwFocused: true, pwVisible: true })).toBe("wrong");
  });

  it("hides eyes when password is focused and masked, peeks when shown, idles otherwise", () => {
    expect(resolveBearState({ waking: false, wrong: false, pwFocused: true, pwVisible: false })).toBe("hide");
    expect(resolveBearState({ waking: false, wrong: false, pwFocused: true, pwVisible: true })).toBe("peek");
    expect(resolveBearState({ waking: false, wrong: false, pwFocused: false, pwVisible: true })).toBe("idle");
    expect(resolveBearState({ waking: false, wrong: false, pwFocused: false, pwVisible: false })).toBe("idle");
  });
});
