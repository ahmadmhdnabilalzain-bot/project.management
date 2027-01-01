/**
 * Which warning a document is at (design `docs/design/staff-and-company-documents.md` section
 * 5.2). A step is warned of once for each expiry date, so a run that comes late, or twice, sends
 * what is owed and nothing more: a renewal changes the date and starts the steps again.
 *
 * A positive step is "this many days before", 0 is the expiry date, and a negative one counts the
 * repeats after it. `undefined`: nothing is owed yet. These are the app's defaults, not legal
 * deadlines.
 */
export function alertStep(
  daysLeft: number,
  offsetsDays: readonly number[],
  expiredRepeatDays: number,
): number | undefined {
  if (daysLeft > 0) {
    const reached = offsetsDays.filter((offset) => offset >= daysLeft);
    return reached.length === 0 ? undefined : Math.min(...reached);
  }
  const periods = Math.floor(-daysLeft / expiredRepeatDays);
  // Never `-0`: it is the key of a stored row.
  return periods === 0 ? 0 : -periods * expiredRepeatDays;
}
