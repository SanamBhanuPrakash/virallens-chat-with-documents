"use client";
import { useId, useRef, useState } from "react";
import { Icon } from "./icons";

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

export function PasswordField({
  value,
  onChange,
  mode,
  label = "Password",
  error,
  onFocusChange,
  onShowChange,
}: {
  value: string;
  onChange: (v: string) => void;
  mode: "login" | "signup";
  label?: string;
  error?: string;
  onFocusChange?: (focused: boolean) => void;
  onShowChange?: (showing: boolean) => void;
}) {
  const id = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [show, setShow] = useState(false);
  const [caps, setCaps] = useState(false);
  const st = strength(value);
  const capsKey = (e: React.KeyboardEvent) => setCaps(e.getModifierState?.("CapsLock") ?? false);

  const toggleShow = () => {
    const next = !show;
    setShow(next);
    onShowChange?.(next);
  };

  return (
    <div className="fgroup">
      <label htmlFor={id}>{label}</label>
      <div
        ref={wrapRef}
        className="pw"
        onFocus={() => onFocusChange?.(true)}
        onBlur={(e) => {
          if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
          setCaps(false);
          onFocusChange?.(false);
        }}
      >
        <input id={id} className="field" type={show ? "text" : "password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} required minLength={mode === "signup" ? 10 : 1} maxLength={200}
          value={value} onChange={(e) => onChange(e.target.value)} onKeyUp={capsKey} onKeyDown={capsKey} aria-invalid={error ? true : undefined}
          aria-describedby={`${id}-hint`} spellCheck={false} autoCapitalize="none" autoCorrect="off" />
        <button
          type="button"
          className="eye"
          onMouseDown={(e) => e.preventDefault()}
          onClick={toggleShow}
          aria-pressed={show}
          aria-controls={id}
          aria-label={show ? "Hide password" : "Show password"}
          title={show ? "Hide password" : "Show password"}
        >
          <Icon name={show ? "eyeoff" : "eye"} />
        </button>
      </div>
      <div id={`${id}-hint`} aria-live="polite">
        {error && <p className="fmsg is-error">{error}</p>}
        {caps && <p className="fmsg is-error">Caps Lock is on.</p>}
        {mode === "signup" && value && !error && <div className={`meter fmsg ${st.score < 2 ? "weak" : ""}`} role="status">{[1, 2, 3, 4].map((n) => <i key={n} className={st.score >= n ? "on" : ""} aria-hidden />)}<span>{st.label}{st.hint ? `. ${st.hint}` : ""}</span></div>}
        {mode === "signup" && !value && !error && <p className="fmsg">At least 10 characters. A few random words work well.</p>}
      </div>
    </div>
  );
}
