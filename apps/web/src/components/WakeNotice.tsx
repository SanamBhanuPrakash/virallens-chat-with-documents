/** Calm notice explaining Render free-tier cold starts whenever auth takes longer than ~3 seconds. */
export function WakeNotice() {
  return (
    <div className="notice wake-note" role="status" aria-live="polite">
      <strong>Waking up the server…</strong>
      <span>This demo runs on free hosting that sleeps when idle, so the first request can take 30–50 seconds. No need to refresh.</span>
    </div>
  );
}
