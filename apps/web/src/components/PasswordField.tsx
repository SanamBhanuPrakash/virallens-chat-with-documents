"use client";
import { useId, useState } from "react";

const COMMON = new Set("password password1 passw0rd 123456 1234567890 qwertyuiop qwerty123 letmein welcome1 iloveyou admin123 abc123456 11111111 changeme".split(" "));
/** Honest, local strength estimate: length first, then variety, with common/patterned passwords capped. Not a substitute for server-side rules. */
export function strength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string; hint: string } {
  if (!pw) return { score: 0, label: "", hint: "" };
  const low = pw.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(pw) || /^(0123|1234|abcd|qwer)/.test(low)) return { score: 1, label: "Too common", hint: "Avoid common or patterned passwords." };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  let score = pw.length >= 16 ? 3 : pw.length >= 12 ? 2 : pw.length >= 10 ? 1 : 0;
  if (classes >= 3 && pw.length >= 10) score++; if (/\s/.test(pw) && pw.split(/\s+/).length >= 3 && pw.length >= 14) score = Math.max(score, 3);   // passphrases are welcome
  const s = Math.max(0, Math.min(4, score)) as 0 | 1 | 2 | 3 | 4;
  return { score: s, label: ["Too short", "Weak", "Fair", "Good", "Strong"][s]!, hint: pw.length < 10 ? "Use at least 10 characters." : s < 3 ? "A longer passphrase is stronger than symbols." : "" };
}

export function PasswordField({ value, onChange, mode, label = "Password" }: { value: string; onChange: (v: string) => void; mode: "login" | "signup"; label?: string }) {
  const id = useId(); const [show, setShow] = useState(false); const [caps, setCaps] = useState(false); const st = strength(value);
  const colors = ["bg-sunk", "bg-danger", "bg-warn", "bg-verdigris", "bg-verdigris"];
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      <div className="relative mt-1">
        <input id={id} className="field !pr-11" type={show ? "text" : "password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} maxLength={200}
          value={value} onChange={(e) => onChange(e.target.value)} onKeyUp={(e) => setCaps(e.getModifierState?.("CapsLock") ?? false)} onKeyDown={(e) => setCaps(e.getModifierState?.("CapsLock") ?? false)} onBlur={() => setCaps(false)}
          aria-describedby={`${id}-hint`} spellCheck={false} autoCapitalize="none" autoCorrect="off" />
        <button type="button" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-controls={id} aria-label={show ? "Hide password" : "Show password"} title={show ? "Hide password" : "Show password"}
          className="absolute right-1 top-1/2 -translate-y-1/2 grid place-items-center w-9 h-9 rounded-full text-ink-2 hover:bg-sunk hover:text-ink">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" />{show && <path d="M4 4l16 16" />}</svg>
        </button>
      </div>
      <div id={`${id}-hint`} aria-live="polite" className="mt-1.5 min-h-[1.25rem] text-xs text-ink-3">
        {caps && <p className="text-warn font-medium">Caps Lock is on.</p>}
        {mode === "signup" && value && (
          <div className="flex items-center gap-2" role="status">
            <span className="flex gap-1 w-24" aria-hidden>{[1, 2, 3, 4].map((n) => <span key={n} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${st.score >= n ? colors[st.score] : "bg-sunk"}`} />)}</span>
            <span className="font-medium text-ink-2">{st.label}</span><span className="truncate">{st.hint}</span>
          </div>)}
        {mode === "signup" && !value && <p>At least 10 characters. A few random words make a good passphrase.</p>}
      </div>
    </div>
  );
}
