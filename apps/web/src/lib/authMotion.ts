"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BearState } from "@/components/LoginBear";

/** Delay before showing the calm free-tier cold-start notice on slow requests. */
export const SLOW_WAKE_MS = 2800;

export interface BearSignals {
  waking: boolean;
  wrong: boolean;
  pwFocused: boolean;
  pwVisible: boolean;
}

/** Pure state resolver for the manga login bear across auth and wake signals. */
export function resolveBearState({ waking, wrong, pwFocused, pwVisible }: BearSignals): BearState {
  if (waking) return "waking";
  if (wrong) return "wrong";
  if (pwFocused) return pwVisible ? "peek" : "hide";
  return "idle";
}

/** Tracks Render cold-start latency via both `vl-waking` retries and active submission time. */
export function useSlowWake(busy: boolean): boolean {
  const [busySlow, setBusySlow] = useState(false);
  const [serverWaking, setServerWaking] = useState(false);

  useEffect(() => {
    const onWaking = (e: Event) => {
      setServerWaking(Boolean((e as CustomEvent<boolean>).detail));
    };
    window.addEventListener("vl-waking", onWaking);
    return () => window.removeEventListener("vl-waking", onWaking);
  }, []);

  useEffect(() => {
    if (!busy) {
      setBusySlow(false);
      return;
    }
    const timer = window.setTimeout(() => setBusySlow(true), SLOW_WAKE_MS);
    return () => window.clearTimeout(timer);
  }, [busy]);

  return busySlow || serverWaking;
}

/** Triggers a brief bear-flop + card-shake reaction on validation or auth errors. */
export function useWrongPulse() {
  const [wrong, setWrong] = useState(false);
  const [shakeKey, setShakeKey] = useState(0);
  const timerRef = useRef<number | null>(null);

  const clearWrong = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setWrong(false);
  }, []);

  const triggerWrong = useCallback(() => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    setWrong(true);
    setShakeKey((k) => k + 1);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setWrong(false);
    }, 2200);
  }, []);

  useEffect(() => clearWrong, [clearWrong]);

  return { wrong, shakeKey, triggerWrong, clearWrong };
}
