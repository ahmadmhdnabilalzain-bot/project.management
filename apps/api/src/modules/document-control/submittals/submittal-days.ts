import {
  CalendarService,
  DrizzleCalendarSettings,
  type WorkingCalendar,
} from '../../../platform/calendar/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';

/** What the dates of a submittal are counted with: the time, and the project's days off. */
export interface SubmittalDays extends Clock {
  calendar(tx: TenantTransaction): Promise<WorkingCalendar>;
}

export function submittalDays(clock: Clock = systemClock): SubmittalDays {
  const calendars = new CalendarService(new DrizzleCalendarSettings());
  return { now: () => clock.now(), calendar: (tx) => calendars.forTenant(tx) };
}
