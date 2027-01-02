import { type DateRange, dayNumber, type IsoDate, isWithin, MINUTES_PER_DAY } from './dates.js';
import type { PayRules } from './rules.js';
import type { Segment, WorkDay } from './work-days.js';

/** The day's normal minutes: the contract's, never above the law's, reduced in Ramadan. */
export function normalMinutesFor(
  date: IsoDate,
  contractMinutes: number,
  ramadan: readonly DateRange[],
  rules: PayRules,
): number {
  const normal = Math.min(contractMinutes, rules.normalDailyMinutes);
  if (!ramadan.some((range) => isWithin(date, range))) return normal;
  return Math.max(0, normal - rules.ramadanReductionMinutes);
}

export interface ClassifiedTime {
  readonly normalMinutes: number;
  readonly dayOvertimeMinutes: number;
  readonly nightOvertimeMinutes: number;
}

/** Minutes of `segment` inside the night window, on this day or the one a long shift runs into. */
function nightMinutes(segment: Segment, { nightWindow }: PayRules): number {
  const { startMinute, endMinute } = nightWindow;
  const length = (endMinute - startMinute + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return [-1, 0, 1].reduce((total, offset) => {
    const start = startMinute + offset * MINUTES_PER_DAY;
    const overlap = Math.min(segment.end, start + length) - Math.max(segment.start, start);
    return total + Math.max(0, overlap);
  }, 0);
}

/**
 * Splits a day in time order: the first `normalMinutes` are normal, the rest is overtime, and the
 * part of the overtime inside the night window is night overtime unless the person works shifts.
 */
export function classifyTime(
  day: WorkDay,
  normalMinutes: number,
  shiftWorker: boolean,
  rules: PayRules,
): ClassifiedTime {
  let normalLeft = normalMinutes;
  let overtime = 0;
  let night = 0;
  for (const segment of [...day.segments].sort((a, b) => a.start - b.start)) {
    const normalPart = Math.min(normalLeft, segment.end - segment.start);
    normalLeft -= normalPart;
    const extra = { start: segment.start + normalPart, end: segment.end };
    overtime += extra.end - extra.start;
    if (!shiftWorker) night += nightMinutes(extra, rules);
  }
  return {
    normalMinutes: normalMinutes - normalLeft,
    dayOvertimeMinutes: overtime - night,
    nightOvertimeMinutes: night,
  };
}

const THREE_WEEKS = 21;

export type LimitWarning =
  | { readonly limit: 'daily_overtime'; readonly date: IsoDate; readonly minutes: number }
  | { readonly limit: 'three_weeks'; readonly date: IsoDate; readonly minutes: number };

/**
 * The limits warn and never cut pay: time worked is paid (design §4). The three-week limit counts
 * all work in the 21 days that end on `date`, so pass the 20 days before the month as well.
 */
export function limitWarnings(
  days: readonly {
    readonly date: IsoDate;
    readonly workedMinutes: number;
    readonly overtimeMinutes: number;
  }[],
  rules: PayRules,
): LimitWarning[] {
  const warnings: LimitWarning[] = [];
  for (const { date, overtimeMinutes } of days) {
    if (overtimeMinutes > rules.maxDailyOvertimeMinutes) {
      warnings.push({ limit: 'daily_overtime', date, minutes: overtimeMinutes });
    }
    const last = dayNumber(date);
    const minutes = days
      .filter((other) => {
        const age = last - dayNumber(other.date);
        return age >= 0 && age < THREE_WEEKS;
      })
      .reduce((total, other) => total + other.workedMinutes, 0);
    if (minutes > rules.maxThreeWeekMinutes) warnings.push({ limit: 'three_weeks', date, minutes });
  }
  return warnings;
}
