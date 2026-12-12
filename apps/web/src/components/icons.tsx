/* One hand-written 24px line set, taken from the approved prototype. The strings are constants in this file. */
const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  file: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M14 3v4h4"/>',
  text: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>',
  sheet: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M14 3v4h4M9 11.5h6v6H9zM9 14.5h6M12 11.5v6"/>',
  upload: '<path d="M12 16V5M7.5 9 12 4.5 16.5 9M5 16v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 19h14"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  stop: '<rect x="7" y="7" width="10" height="10" rx="1.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  shield: '<path d="M12 3 5 6v5.5c0 4.3 2.9 7.8 7 9.5 4.1-1.7 7-5.2 7-9.5V6l-7-3Z"/>',
  verified: '<path d="M12 3 5 6v5.5c0 4.3 2.9 7.8 7 9.5 4.1-1.7 7-5.2 7-9.5V6l-7-3Z"/><path d="m8.8 12 2.2 2.2 4.2-4.4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M4 4l16 16M9.5 5.8A9 9 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.4M14.2 14.2a3 3 0 0 1-4.3-4.3M6.3 7.4A16 16 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4-.9"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  moon: '<path d="M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10Z"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  trash: '<path d="M4 7h16M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M6.5 7l.8 12a1 1 0 0 0 1 1h7.4a1 1 0 0 0 1-1l.8-12M10 11v5M14 11v5"/>',
  left: '<path d="m14.5 6-6 6 6 6"/>',
  right: '<path d="m9.5 6 6 6-6 6"/>',
  down: '<path d="m6 9.5 6 6 6-6"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M15 9V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h4"/>',
  like: '<path d="M7 11v9H4v-9h3ZM7 11l4-7c1.3 0 2.2 1 2 2.3L12.5 10H18a2 2 0 0 1 2 2.4l-1.3 6A2 2 0 0 1 16.7 20H7"/>',
  dislike: '<path d="M17 13V4h3v9h-3ZM17 13l-4 7c-1.3 0-2.2-1-2-2.3l.5-3.7H6a2 2 0 0 1-2-2.4l1.3-6A2 2 0 0 1 7.3 4H17"/>',
  alert: '<path d="M12 4 3 19.5h18L12 4ZM12 10v4M12 17v.01"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.01"/>',
  chat: '<path d="M5 5h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 3.5V17H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/>',
  library: '<path d="M5 4v16M9 4v16M13 5l5 14.5"/>',
  logout: '<path d="M10 4H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M15 8l4 4-4 4M19 12H9"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v4h-4"/>',
  more: '<path d="M12 5.5v.01M12 12v.01M12 18.5v.01" stroke-width="2.6"/>',
  keyboard: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01M11 10h.01M15 10h.01M17 14h.01M7 14h.01M10 14h4"/>',
  why: '<path d="M11 6h9M11 12h9M11 18h9M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17"/>',
  edit: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3ZM14.5 7.5l3 3"/>',
  folder: '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.4l2 2.4H19a1.5 1.5 0 0 1 1.5 1.5V17a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 17V7Z"/>',
  code: '<path d="M7 3h7l4 4v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M14 3v4h4M10.5 12l-2 2.5 2 2.5M13.5 12l2 2.5-2 2.5"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m6 17 4.5-4.5 3 3 2-2L19 17"/>',
  sparkle: '<path d="m11 4 1.7 4.8 4.8 1.7-4.8 1.7L11 17l-1.7-4.8-4.8-1.7 4.8-1.7L11 4ZM18 15l.8 2.2L21 18l-2.2.8L18 21l-.8-2.2L15 18l2.2-.8L18 15Z"/>',
  follow: '<path d="M5 4v9a2 2 0 0 0 2 2h11M14 11l4 4-4 4"/>',
  offline: '<path d="M4 4l16 16M8.5 16a5 5 0 0 1 6-.6M5 12.5a10 10 0 0 1 3.5-2.2M2 9a15 15 0 0 1 3.5-2.3M12 5a15 15 0 0 1 10 4M15.5 10.5a10 10 0 0 1 3.5 2M12 19.5v.01"/>',
};
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg className="ic" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: PATHS[name] }} />;
}
export function Brand() {
  return <span className="brand"><svg className="logo-mark" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6.5" fill="var(--logo-bg)" /><path d="M7 8h10M7 16h6" stroke="var(--logo-fg)" strokeWidth="1.8" strokeLinecap="round" /><path d="M7 12h10" stroke="var(--logo-hl)" strokeWidth="3" strokeLinecap="round" /></svg><span>ViralLens</span></span>;
}
const LOOKS: [IconName, RegExp][] = [
  ["sheet", /\.(xlsx|xls|ods|csv|tsv)$/i], ["image", /\.(png|jpe?g|webp|gif|bmp|tiff?|heic|svg)$/i], ["text", /\.(docx?|odt|rtf|txt|text|md|markdown|rst|tex|log|html?|eml|msg|epub)$/i],
  ["code", /\.(jsonl?|ndjson|xml|ya?ml|toml|ini|cfg|conf|env|py|[mc]?js|tsx?|jsx|java|kt|swift|c|h|cpp|hpp|cc|cs|go|rs|rb|php|sql|sh|ps1|bat|s?css|less|vue|svelte|r|scala|dart|lua|pl|tf|proto|graphql|ipynb)$/i],
];
export const fileIcon = (name: string): IconName => LOOKS.find(([, re]) => re.test(name))?.[0] ?? "file";
