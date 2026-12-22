/** When a download has been running, leaving out the time it was paused. */
export interface Timing {
  elapsedMs?: number; // from earlier runs
  runStartedAt?: number; // only while running
}

export const elapsed = (timing: Timing, now: number): number =>
  (timing.elapsedMs ?? 0) + (timing.runStartedAt ? Math.max(0, now - timing.runStartedAt) : 0);

export function formatDuration(ms: number): string {
  const total = Math.floor(ms / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(total % 60)}` : `${minutes}:${two(total % 60)}`;
}

/** Projected from the speed so far; unknown until at least half an item is done. */
export function timeLeft(spentMs: number, done: number, total: number): number | undefined {
  return done >= 0.5 ? Math.round((spentMs * (total - done)) / done) : undefined;
}
