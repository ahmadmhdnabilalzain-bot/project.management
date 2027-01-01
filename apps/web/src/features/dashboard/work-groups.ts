import type { WorkItemResponse } from '@pm/contracts';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';

export const WORK_GROUPS = ['overdue', 'today', 'upcoming', 'undated'] as const;
export type WorkGroup = (typeof WORK_GROUPS)[number];

/** The calendar day in site time, as `2026-12-22`. */
const siteDay = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(at);

/** Late is the server's word for it; today is the day on site, whatever this machine's zone. */
export function groupOf(item: Pick<WorkItemResponse, 'dueAt' | 'overdue'>, now: Date): WorkGroup {
  if (item.dueAt === null) return 'undated';
  if (item.overdue) return 'overdue';
  return siteDay(new Date(item.dueAt)) === siteDay(now) ? 'today' : 'upcoming';
}
