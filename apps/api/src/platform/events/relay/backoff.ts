/** Exponential backoff with full jitter: 1 s doubling to a 30 s cap (ADR-0013 D2). */
export function backoffMs(attempt: number, random: () => number): number {
  const ceiling = Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}
