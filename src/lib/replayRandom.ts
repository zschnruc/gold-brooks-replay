/**
 * Pick a replay start uniformly from every bar that still has a future bar.
 * The final bar is excluded when possible so the user can always step forward.
 */
export function randomReplayIndex(total: number, random: () => number = Math.random): number | null {
  const count = Math.max(0, Math.floor(total));
  if (count === 0) return null;
  if (count === 1) return 0;
  const value = random();
  const normalized = Number.isFinite(value) ? Math.min(1 - Number.EPSILON, Math.max(0, value)) : 0;
  return Math.floor(normalized * (count - 1));
}
