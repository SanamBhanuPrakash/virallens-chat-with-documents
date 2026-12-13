/** Calm status notice shown when free-tier API hosting takes >2.8s to wake up. */
export function WakeNotice() {
  return (
    <div className="notice wake-note" role="status" aria-live="polite">
      <strong>Waking API server</strong>
      <span>Free-tier hosting sleeps after inactivity, so the first request takes 30–50 s. Keep this tab open and it will continue automatically.</span>
    </div>
  );
}
