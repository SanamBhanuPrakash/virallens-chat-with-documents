"use client";
import { useEffect, useRef } from "react";

export type BearState = "idle" | "hide" | "peek" | "wrong" | "waking";

interface LoginBearProps {
  state: BearState;
  lookTarget?: HTMLElement | null;
  message?: string | null;
}

const DEFAULT_SAYS: Record<BearState, string> = {
  idle: "",
  hide: "Not looking.",
  peek: "One eye only.",
  wrong: "Hmm, check those details.",
  waking: "Warming up…",
};

/** Manga-style login bear inspired by clean ink-and-cel character animation. */
export function LoginBear({ state, lookTarget, message }: LoginBearProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<BearState>(state);
  stateRef.current = state;

  const setLook = (dx: number, dy: number) => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--lx", `${dx.toFixed(2)}px`);
    el.style.setProperty("--ly", `${dy.toFixed(2)}px`);
  };

  useEffect(() => {
    if (state === "hide" || state === "wrong") setLook(0, 0);
  }, [state]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      if (stateRef.current === "hide" || stateRef.current === "wrong") return;
      if (raf) return;
      const { clientX, clientY } = e;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const el = stageRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = Math.max(-1, Math.min(1, (clientX - cx) / 260));
        const dy = Math.max(-1, Math.min(1, (clientY - cy) / 220));
        setLook(dx * 5.2, dy * 3.8);
      });
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  useEffect(() => {
    if (!lookTarget || typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const trackInput = () => {
      if (stateRef.current === "hide" || stateRef.current === "wrong") return;
      const el = stageRef.current;
      if (!el) return;
      const sr = el.getBoundingClientRect();
      const tr = lookTarget.getBoundingClientRect();
      const val = lookTarget instanceof HTMLInputElement ? lookTarget.value : "";
      const progress = Math.min(1, val.length / 26);
      const tx = tr.left + 16 + progress * Math.max(0, tr.width - 36);
      const ty = tr.top + tr.height / 2;
      const dx = Math.max(-1, Math.min(1, (tx - (sr.left + sr.width / 2)) / 240));
      const dy = Math.max(-1, Math.min(1, (ty - (sr.top + sr.height / 2)) / 200));
      setLook(dx * 5.2, dy * 3.8);
    };

    lookTarget.addEventListener("focus", trackInput);
    lookTarget.addEventListener("input", trackInput);
    return () => {
      lookTarget.removeEventListener("focus", trackInput);
      lookTarget.removeEventListener("input", trackInput);
    };
  }, [lookTarget]);

  const caption = message === undefined ? DEFAULT_SAYS[state] : (message ?? "");

  return (
    <div ref={stageRef} className={`bear-stage is-${state}`} aria-hidden="true">
      <div className="bear-halo">
        <svg className="bear-svg" viewBox="0 0 120 100" fill="none">
          {/* Body */}
          <path
            className="bear-torso"
            d="M28 100 C28 74 42 66 60 66 C78 66 92 74 92 100 Z"
            fill="#8D6142"
            stroke="#261C15"
            strokeWidth="2.6"
            strokeLinejoin="round"
          />
          <ellipse cx="60" cy="86" rx="16" ry="13" fill="#B58460" opacity=".45" />

          {/* Ears (articulated for wrong-flop & waking-perk) */}
          <g className="bear-ears">
            <g className="bear-ear e1">
              <circle cx="32" cy="26" r="13.5" fill="#8D6142" stroke="#261C15" strokeWidth="2.6" />
              <circle cx="32" cy="27" r="7.2" fill="#E7AD9B" />
            </g>
            <g className="bear-ear e2">
              <circle cx="88" cy="26" r="13.5" fill="#8D6142" stroke="#261C15" strokeWidth="2.6" />
              <circle cx="88" cy="27" r="7.2" fill="#E7AD9B" />
            </g>
          </g>

          {/* Head */}
          <g className="bear-head">
            <ellipse cx="60" cy="54" rx="34" ry="30" fill="#B4835E" stroke="#261C15" strokeWidth="2.6" />
            {/* Forehead tuft */}
            <path d="M55 24 Q60 19 65 24" stroke="#261C15" strokeWidth="2.1" strokeLinecap="round" fill="none" />

            {/* Cheek blush */}
            <ellipse className="bear-blush" cx="35" cy="60" rx="6" ry="3.3" fill="#F08A92" opacity=".55" />
            <ellipse className="bear-blush" cx="85" cy="60" rx="6" ry="3.3" fill="#F08A92" opacity=".55" />

            {/* Eyebrows */}
            <g className="bear-brows" stroke="#261C15" strokeWidth="2.1" strokeLinecap="round">
              <path className="b1" d="M40 38.5 Q46 36.2 52 38.5" />
              <path className="b2" d="M68 38.5 Q74 36.2 80 38.5" />
            </g>

            {/* Open eyes */}
            <g className="bear-eyes">
              <circle cx="46" cy="47.5" r="7.2" fill="#FFFDF8" stroke="#261C15" strokeWidth="2.1" />
              <circle cx="74" cy="47.5" r="7.2" fill="#FFFDF8" stroke="#261C15" strokeWidth="2.1" />
              <g className="bear-pupil">
                <circle cx="46" cy="47.5" r="4.4" fill="#231914" />
                <circle cx="74" cy="47.5" r="4.4" fill="#231914" />
                <circle cx="47.6" cy="45.8" r="1.55" fill="#FFF" />
                <circle cx="75.6" cy="45.8" r="1.55" fill="#FFF" />
              </g>
              <circle className="bear-lid l1" cx="46" cy="47.5" r="7.5" fill="#B4835E" />
              <circle className="bear-lid l2" cx="74" cy="47.5" r="7.5" fill="#B4835E" />
            </g>

            {/* Closed-eye arcs */}
            <path className="bear-closed" d="M40 48 Q46 53 52 48 M68 48 Q74 53 80 48" stroke="#261C15" strokeWidth="2.4" strokeLinecap="round" fill="none" />

            {/* Muzzle + nose + mouth */}
            <ellipse cx="60" cy="61.5" rx="13.5" ry="10.2" fill="#F2D7BD" stroke="#261C15" strokeWidth="2.1" />
            <ellipse cx="60" cy="57.5" rx="4.6" ry="3.2" fill="#261C15" />
            <ellipse cx="58.7" cy="56.5" rx="1.3" ry="0.75" fill="#FFF" opacity=".45" />
            <path className="bear-mouth bear-m-smile" d="M55 64.5 Q60 69 65 64.5" stroke="#261C15" strokeWidth="2.1" strokeLinecap="round" fill="none" />
            <path className="bear-mouth bear-m-bad" d="M55 67.5 Q60 63 65 67.5" stroke="#261C15" strokeWidth="2.1" strokeLinecap="round" fill="none" />
            <ellipse className="bear-mouth bear-m-wake" cx="60" cy="65.2" rx="2.6" ry="2.2" fill="#261C15" />

            {/* Manga sleep z / alert spark / sweat drop */}
            <text className="bear-zz" x="93" y="29" fontSize="11" fontWeight="800" fill="currentColor">z</text>
            <g className="bear-wake-spark" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="60" y1="12" x2="60" y2="17" />
              <line x1="50" y1="15" x2="52.5" y2="19" />
              <line x1="70" y1="15" x2="67.5" y2="19" />
            </g>
            <path className="bear-sweat" d="M97 34 Q101 41 97 44 A3.4 3.4 0 1 1 93 44 Q93 41 97 34 Z" fill="#8CD7FA" stroke="#261C15" strokeWidth="1.5" />
          </g>

          {/* Paws tucking up gently to shield eyes */}
          <g className="bear-paws">
            <g className="bear-paw p1">
              <ellipse cx="45" cy="70" rx="10" ry="8" fill="#A0704D" stroke="#261C15" strokeWidth="2.3" />
              <ellipse cx="45" cy="69" rx="4.2" ry="2.8" fill="#E7AD9B" opacity=".75" />
            </g>
            <g className="bear-paw p2">
              <ellipse cx="75" cy="70" rx="10" ry="8" fill="#A0704D" stroke="#261C15" strokeWidth="2.3" />
              <ellipse cx="75" cy="69" rx="4.2" ry="2.8" fill="#E7AD9B" opacity=".75" />
            </g>
          </g>
        </svg>
      </div>
      <p className={`bear-say ${caption ? "is-shown" : ""}`}>{caption || "\u00a0"}</p>
    </div>
  );
}
