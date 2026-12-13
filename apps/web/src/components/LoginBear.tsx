"use client";
import { useEffect, useId, useRef } from "react";

export type BearState = "idle" | "hide" | "peek" | "wrong" | "waking";

interface LoginBearProps {
  state: BearState;
  lookTarget?: HTMLElement | null;
}

/** Minimalist 2.5D SVG bear mascot inside a circular medallion with an orbital wake ring. */
export function LoginBear({ state, lookTarget }: LoginBearProps) {
  const uid = useId().replace(/:/g, "");
  const stageRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<BearState>(state);
  stateRef.current = state;

  const setLook = (x: number, y: number) => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty("--lx", x.toFixed(3));
    el.style.setProperty("--ly", y.toFixed(3));
  };

  useEffect(() => {
    if (state === "hide" || state === "wrong") setLook(0, 0);
  }, [state]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || raf) return;
      if (stateRef.current === "hide" || stateRef.current === "wrong") return;
      const { clientX, clientY } = e;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const el = stageRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const dx = Math.max(-1, Math.min(1, (clientX - (r.left + r.width / 2)) / 280));
        const dy = Math.max(-1, Math.min(1, (clientY - (r.top + r.height / 2)) / 240));
        setLook(dx, dy);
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
      const progress = Math.min(1, val.length / 28);
      const tx = tr.left + 16 + progress * Math.max(0, tr.width - 36);
      const ty = tr.top + tr.height / 2;
      const dx = Math.max(-1, Math.min(1, (tx - (sr.left + sr.width / 2)) / 240));
      const dy = Math.max(-1, Math.min(1, (ty - (sr.top + sr.height / 2)) / 220));
      setLook(dx, dy);
    };

    lookTarget.addEventListener("focus", trackInput);
    lookTarget.addEventListener("input", trackInput);
    return () => {
      lookTarget.removeEventListener("focus", trackInput);
      lookTarget.removeEventListener("input", trackInput);
    };
  }, [lookTarget]);

  const furId = `${uid}-fur`;
  const coatId = `${uid}-coat`;
  const earId = `${uid}-ear`;
  const muzzleId = `${uid}-muz`;
  const pawId = `${uid}-paw`;
  const clipId = `${uid}-clip`;

  return (
    <div ref={stageRef} className={`bear-stage is-${state}`} aria-hidden="true">
      <div className="bear-medallion">
        <svg className="bear-ring" viewBox="0 0 84 84" fill="none">
          <circle className="bear-ring-track" cx="42" cy="42" r="40" />
          <circle className="bear-ring-arc" cx="42" cy="42" r="40" pathLength="100" />
        </svg>

        <svg className="bear-svg" viewBox="0 0 100 100" fill="none">
          <defs>
            <linearGradient id={furId} x1="50" y1="22" x2="50" y2="75" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#8F654C" />
              <stop offset="100%" stopColor="#724D38" />
            </linearGradient>
            <linearGradient id={coatId} x1="50" y1="72" x2="50" y2="104" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#6B4733" />
              <stop offset="100%" stopColor="#553726" />
            </linearGradient>
            <linearGradient id={earId} x1="50" y1="18" x2="50" y2="42" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#7C543E" />
              <stop offset="100%" stopColor="#65412E" />
            </linearGradient>
            <linearGradient id={muzzleId} x1="50" y1="41" x2="50" y2="71" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#EAD8C8" />
              <stop offset="100%" stopColor="#D7BDAA" />
            </linearGradient>
            <linearGradient id={pawId} x1="50" y1="34" x2="50" y2="106" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#865D45" />
              <stop offset="100%" stopColor="#64412E" />
            </linearGradient>
            <clipPath id={clipId}>
              <circle cx="50" cy="50" r="48" />
            </clipPath>
          </defs>

          <g clipPath={`url(#${clipId})`}>
            {/* Shoulders & subtle chin occlusion */}
            <path
              className="bear-torso"
              d="M15 104 C17 82 31 74 50 74 C69 74 83 82 85 104 Z"
              fill={`url(#${coatId})`}
            />
            <ellipse cx="50" cy="74" rx="16" ry="3.5" fill="#2A1912" opacity=".12" />

            {/* Articulated head assembly */}
            <g className="bear-head">
              {/* Compact rounded bear ears */}
              <g className="bear-ear e1">
                <circle cx="27.5" cy="30.5" r="10" fill={`url(#${earId})`} />
                <circle cx="28" cy="31" r="5" fill="#4D3022" opacity=".78" />
              </g>
              <g className="bear-ear e2">
                <circle cx="72.5" cy="30.5" r="10" fill={`url(#${earId})`} />
                <circle cx="72" cy="31" r="5" fill="#4D3022" opacity=".78" />
              </g>

              {/* Wide-cheek, sturdy-jaw bear cranium */}
              <path
                d="M50 23 C65 23 75 30 77.5 43.5 C79.5 55.5 74.5 68 62.5 72 C55.5 74 44.5 74 37.5 72 C25.5 68 20.5 55.5 22.5 43.5 C25 30 35 23 50 23 Z"
                fill={`url(#${furId})`}
              />
              {/* Subtle brow warmth */}
              <ellipse cx="50" cy="27.5" rx="14" ry="4" fill="#A67A5E" opacity=".22" />

              {/* Inner facial plane for 2.5D parallax */}
              <g className="bear-face">
                {/* Soft tonal brows */}
                <g className="bear-brows" stroke="#4D3124" strokeWidth="1.8" strokeLinecap="round" opacity=".75">
                  <path className="b1" d="M33.5 36.5 Q37 35 40.5 36.5" />
                  <path className="b2" d="M59.5 36.5 Q63 35 66.5 36.5" />
                </g>

                {/* Bear eyes */}
                <g className="bear-eye-group">
                  <g className="bear-eye e-left">
                    <ellipse cx="37" cy="43.5" rx="3.4" ry="3.8" fill="#1E141B" />
                    <g className="bear-glint">
                      <circle cx="35.9" cy="42.1" r="1.15" fill="#FFF" opacity=".92" />
                      <circle cx="38" cy="44.7" r="0.45" fill="#FFF" opacity=".42" />
                    </g>
                  </g>
                  <g className="bear-eye e-right">
                    <ellipse cx="63" cy="43.5" rx="3.4" ry="3.8" fill="#1E141B" />
                    <g className="bear-glint">
                      <circle cx="61.9" cy="42.1" r="1.15" fill="#FFF" opacity=".92" />
                      <circle cx="64" cy="44.7" r="0.45" fill="#FFF" opacity=".42" />
                    </g>
                  </g>
                  {/* Closed eyelid lines shown during blink / hide / left-peek */}
                  <path className="bear-closed c-left" d="M33.4 43.8 Q37 46.2 40.6 43.8" stroke="#2D1D16" strokeWidth="2" strokeLinecap="round" />
                  <path className="bear-closed c-right" d="M59.4 43.8 Q63 46.2 66.6 43.8" stroke="#2D1D16" strokeWidth="2" strokeLinecap="round" />
                </g>

                {/* Tapered snout bridge & rounded muzzle */}
                <path
                  d="M50 42 C54 42 56 45 58 49 C62 53 64 58.5 62 64 C60 69 55 70.5 50 70.5 C45 70.5 40 69 38 64 C36 58.5 38 53 42 49 C44 45 46 42 50 42 Z"
                  fill={`url(#${muzzleId})`}
                />
                {/* Soft snout specular */}
                <ellipse cx="50" cy="45.5" rx="3.6" ry="2.2" fill="#FFF" opacity=".28" />

                {/* Bear shield nose */}
                <path
                  d="M43.2 51.5 C43.2 49.3 56.8 49.3 56.8 51.5 C56.8 54.6 53 57.6 50 57.6 C47 57.6 43.2 54.6 43.2 51.5 Z"
                  fill="#241820"
                />
                <ellipse cx="47.4" cy="51" rx="2.3" ry="0.85" fill="#FFF" opacity=".24" />

                {/* Philtrum & calm bear muzzle line */}
                <path className="bear-m-calm" d="M50 57.6 L50 61.5 M44.8 62.6 Q47.4 64.8 50 61.5 Q52.6 64.8 55.2 62.6" stroke="#4D3327" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" />
                <path className="bear-m-err" d="M50 57.6 L50 62 M45.4 64 Q50 61.8 54.6 64" stroke="#4D3327" strokeWidth="1.65" strokeLinecap="round" />
              </g>
            </g>

            {/* Foreground paws rising naturally from shoulders to shield eyes, leaving nose & muzzle clear */}
            <g className="bear-paws">
              <g className="bear-paw p1">
                <rect x="21" y="34" width="21" height="72" rx="10.5" fill="#2A1912" opacity=".18" transform="translate(1.2 1.8)" />
                <rect x="21" y="34" width="21" height="72" rx="10.5" fill={`url(#${pawId})`} stroke="#A17458" strokeWidth=".65" strokeOpacity=".45" />
                <path d="M27.5 35.2 V39 M31.5 34.7 V39 M35.5 35.2 V39" stroke="#4D3022" strokeWidth="1.35" strokeLinecap="round" opacity=".55" />
              </g>
              <g className="bear-paw p2">
                <rect x="58" y="34" width="21" height="72" rx="10.5" fill="#2A1912" opacity=".18" transform="translate(-1.2 1.8)" />
                <rect x="58" y="34" width="21" height="72" rx="10.5" fill={`url(#${pawId})`} stroke="#A17458" strokeWidth=".65" strokeOpacity=".45" />
                <path d="M64.5 35.2 V39 M68.5 34.7 V39 M72.5 35.2 V39" stroke="#4D3022" strokeWidth="1.35" strokeLinecap="round" opacity=".55" />
              </g>
            </g>
          </g>
        </svg>
      </div>
    </div>
  );
}
