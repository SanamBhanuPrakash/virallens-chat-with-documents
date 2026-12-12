"use client";
/** A real thumbnail of page 1 (rendered server-side at ingest) with a scan-line while the document is being read. */
export function PageThumb({ url, name, busy, failed }: { url?: string | null; name: string; busy?: boolean; failed?: boolean }) {
  const ext = name.toLowerCase().match(/\.(\w+)$/)?.[1] ?? "";
  return (
    <div className="relative w-[42px] h-[56px] shrink-0 rounded-[3px] overflow-hidden paper-shadow" style={{ background: "var(--page-white)" }} aria-hidden="true">
      {url ? <img src={url} alt="" className="w-full h-full object-cover object-top" draggable={false} /> : (
        <svg viewBox="0 0 42 56" className="w-full h-full" fill="none">
          <g stroke="#1b2620" strokeOpacity=".22" strokeWidth="2.2" strokeLinecap="round"><path d="M7 11h22M7 18h28M7 25h24M7 32h28M7 39h16" /></g>
          {!busy && <text x="21" y="52" textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#1b2620" opacity=".75">{(ext || "doc").toUpperCase()}</text>}
        </svg>)}
      {busy && <div className="scan-line" />}
      {failed && <div className="absolute inset-0 grid place-items-center bg-black/35 text-[10px] font-bold text-white">!</div>}
    </div>
  );
}
