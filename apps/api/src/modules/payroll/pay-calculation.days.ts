/**
 * One worker's month, from their pay terms and gate records (design `docs/design/payroll.md`
 * sections 3 and 4). Pure: what is not known is left for the calculation to block on, never guessed.
 * Leave, confirmed absences, rest-day choices and deductions arrive with their own slices.
 */
import type { CalculatePayRun, PayWage } from '@pm/contracts';
import {
  addDays,
  buildWorkDays,
  type ClockEvent,
  datesOfMonth,
  type DayInput,
  type PayLineInput,
  type WorkDay,
} from '@pm/payroll';
import { civilDate, isoWeekday } from '../../platform/calendar/civil-date.js';

/** Days before the month that the three-week limit looks back on. */
export const LOOK_BACK_DAYS = 20;

/** Design section 3: a longer pair counts no time, and a longer stretch has the break taken off. */
const LONGEST_SHIFT_MINUTES = 16 * 60;
const BREAK_AFTER_MINUTES = 5 * 60;

export interface PayTerms {
  readonly startDate: string;
  readonly endDate: string | null;
  readonly dailyMinutes: number;
  readonly restDay: number;
  readonly shiftWorker: boolean;
  readonly unpaidBreakMinutes: number;
}

export interface MonthContext {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly holidays: ReadonlySet<string>;
  readonly ramadan: CalculatePayRun['ramadan'];
}

function dayOf(
  date: string,
  terms: PayTerms,
  holidays: ReadonlySet<string>,
  work: WorkDay | undefined,
): DayInput {
  const isRestDay = isoWeekday(civilDate(date)) === terms.restDay;
  const kind = holidays.has(date) ? 'public_holiday' : isRestDay ? 'rest_day' : 'working';
  return { date, kind, ...(work === undefined ? {} : { work }) };
}

export function payLineInput(
  context: MonthContext,
  terms: PayTerms,
  wage: PayWage,
  events: readonly ClockEvent[],
): PayLineInput {
  const dates = datesOfMonth(context.month);
  const first = dates[0] ?? '';
  const work = new Map(
    buildWorkDays(events, {
      longestShiftMinutes: LONGEST_SHIFT_MINUTES,
      breakAfterMinutes: BREAK_AFTER_MINUTES,
      unpaidBreakMinutes: terms.unpaidBreakMinutes,
    }).map((day) => [day.date, day]),
  );
  const employed = dates.filter(
    (date) => date >= terms.startDate && (terms.endDate === null || date <= terms.endDate),
  );
  const earliest = addDays(first, -LOOK_BACK_DAYS);
  return {
    month: context.month,
    startDate: terms.startDate,
    ...(terms.endDate === null ? {} : { endDate: terms.endDate }),
    wage,
    contractDailyMinutes: terms.dailyMinutes,
    shiftWorker: terms.shiftWorker,
    ramadan: context.ramadan,
    days: employed.map((date) => dayOf(date, terms, context.holidays, work.get(date))),
    earlierDays: [...work.values()]
      .filter((day) => day.date >= earliest && day.date < first)
      .map(({ date, workedMinutes }) => ({ date, workedMinutes })),
    deductions: [],
  };
}
