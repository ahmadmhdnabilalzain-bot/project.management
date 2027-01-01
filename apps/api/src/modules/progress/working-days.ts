import { indexWorkingDays, type WorkingDayCount } from '@pm/progress';
import { civilDate, WorkingCalendar } from '../../platform/calendar/index.js';
import { readCalendar } from '../../platform/calendar/calendar-admin.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

export interface DateSpan {
  readonly plannedStart: string;
  readonly plannedFinish: string;
}

/**
 * Counts working days over the tenant's calendar of today, once for all the spans. A locked
 * baseline is planned from the calendar stored with it instead (RULINGS §29).
 */
export async function workingDaysOf(
  tx: TenantTransaction,
  spans: readonly DateSpan[],
): Promise<WorkingDayCount> {
  if (spans.length === 0) return () => 0;
  const entries = await readCalendar(tx);
  const calendar = new WorkingCalendar({
    weekendDays: entries.weekendDays as ConstructorParameters<
      typeof WorkingCalendar
    >[0]['weekendDays'],
    holidays: entries.holidays.map((holiday) => holiday.date),
  });
  const first = spans.map((span) => span.plannedStart).sort()[0] ?? '';
  const last = spans
    .map((span) => span.plannedFinish)
    .sort()
    .at(-1);
  return indexWorkingDays(
    { isWorkingDay: (date) => calendar.isWorkingDay(civilDate(date)) },
    first,
    last ?? first,
  );
}
