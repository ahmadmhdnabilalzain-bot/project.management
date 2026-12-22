import type { ChangePersonRequest, RosterEntry } from './roster.contract.js';

/** What decides whether an assignment has its person on the site. */
export type OnSiteState = Pick<RosterEntry, 'status' | 'fromDate' | 'toDate'>;

/**
 * Whether a field change would take the person off the site, which only the end route may do
 * (`worker:offboard`). A later last day is a plan, so it stays an ordinary change; `today` as a
 * new last day is leaving. Days are `YYYY-MM-DD` on the UAE calendar.
 */
export function takesOffSite(
  current: OnSiteState,
  change: ChangePersonRequest,
  today: string,
): boolean {
  // A last day in the past says the person has already left, whatever the assignment was.
  if (typeof change.toDate === 'string' && change.toDate < today) return true;
  const onSite =
    current.status === 'active' &&
    current.fromDate <= today &&
    (current.toDate === null || current.toDate >= today);
  if (!onSite) return false;
  return (
    change.status === 'planned' ||
    (change.fromDate !== undefined && change.fromDate > today) ||
    (change.toDate === today && current.toDate !== today)
  );
}
