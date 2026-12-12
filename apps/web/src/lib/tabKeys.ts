/** WAI-ARIA tabs keyboard pattern: arrows / Home / End move to another tab in the same tablist and select it. Pair with a roving tabIndex. */
export function tabKeys(e: { key: string; currentTarget: HTMLElement; preventDefault: () => void }) {
  const tabs = [...(e.currentTarget.closest("[role=tablist]")?.querySelectorAll<HTMLElement>("[role=tab]") ?? [])];
  const i = tabs.indexOf(e.currentTarget); const n = tabs.length;
  const to = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
  if (i < 0 || to < 0) return;
  e.preventDefault(); tabs[to]!.focus(); tabs[to]!.click();
}
