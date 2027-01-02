/** Which working days a company that reports has sent its report for (design 03 section 3.2.3). */
import type { DsrComplianceDay } from '@pm/contracts';
import { addDays, civilDate } from '../../../platform/calendar/civil-date.js';
import type { WorkingCalendar } from '../../../platform/calendar/working-calendar.js';
import { siteDate } from '../weather/weather-days.js';

/** One report of the period, reduced to what decides its day. */
export interface DayReport {
  readonly date: string;
  /** Sent at least once and not waiting for a correction. */
  readonly sent: boolean;
  readonly returned: boolean;
  readonly lateEntry: boolean;
}

export interface Period {
  readonly from: string;
  readonly to: string;
}

export interface SiteClock {
  readonly now: Date;
  readonly timeZone: string;
  /** `HH:MM` on site, after which a day without a report is missing. */
  readonly submitDueTime: string;
}

export const timeOfDay = (instant: Date, timeZone: string): string =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);

/** The working days of the period that have begun on site, oldest first. */
export function workingDaysOf(
  calendar: Pick<WorkingCalendar, 'isWorkingDay'>,
  { from, to }: Period,
  { now, timeZone }: SiteClock,
): string[] {
  const today = siteDate(now, timeZone);
  const last = to < today ? to : today;
  const days: string[] = [];
  for (let day = civilDate(from); day <= last; day = addDays(day, 1)) {
    if (calendar.isWorkingDay(day)) days.push(day);
  }
  return days;
}

/** A sent report closes its day, whatever else the day holds. */
export function complianceDay(
  date: string,
  reports: readonly DayReport[],
  { now, timeZone, submitDueTime }: SiteClock,
): DsrComplianceDay {
  const ofDay = reports.filter((report) => report.date === date);
  const sent = ofDay.filter((report) => report.sent);
  if (sent.length > 0) {
    return { date, state: 'sent', lateEntry: sent.some((report) => report.lateEntry) };
  }
  if (ofDay.some((report) => report.returned)) {
    return { date, state: 'returned', lateEntry: false };
  }
  const due = date === siteDate(now, timeZone) && timeOfDay(now, timeZone) < submitDueTime;
  return { date, state: due ? 'due' : 'missing', lateEntry: false };
}
