import { addMonths, dayNumber, type IsoDate } from './dates.js';
import { assertWhole } from './errors.js';
import { fraction, toFils } from './money.js';
import type { LeaveTier, PayRules } from './rules.js';

const ELIGIBLE_AFTER_MONTHS = 6;
const FULL_YEAR_MONTHS = 12;
const HUNDREDTHS = 100;

// `toFils` is the package's half-up rounding; here it rounds hundredths of a day.

/** The paid share of the `dayNumberInYear`-th day of a tiered leave, counted from 1. */
export function tieredPaidBp(dayNumberInYear: number, tiers: readonly LeaveTier[]): number {
  assertWhole(dayNumberInYear, 'dayNumberInYear');
  let upTo = 0;
  for (const tier of tiers) {
    upTo += tier.days;
    if (dayNumberInYear <= upTo) return tier.paidBp;
  }
  return 0;
}

/** No sick day is paid during probation (spec 06 R-34). */
export function sickPaidBp(dayNumberInYear: number, inProbation: boolean, rules: PayRules): number {
  return inProbation ? 0 : tieredPaidBp(dayNumberInYear, rules.sickTiers);
}

function completedMonths(start: IsoDate, asOf: IsoDate): number {
  let months = 0;
  while (addMonths(start, months + 1) <= asOf) months += 1;
  return months;
}

/**
 * Annual leave earned from `start` to `asOf`, in hundredths of a day (design §6): nothing up to six
 * months, two days a month until one year, then the yearly days pro rata. Unpaid days do not count.
 */
export function earnedLeaveHundredths(
  start: IsoDate,
  asOf: IsoDate,
  unpaidDays: number,
  rules: PayRules,
): number {
  assertWhole(unpaidDays, 'unpaidDays');
  if (asOf <= addMonths(start, ELIGIBLE_AFTER_MONTHS)) return 0;
  const months = completedMonths(start, asOf);
  if (months < FULL_YEAR_MONTHS) return months * rules.monthlyLeaveAccrualDays * HUNDREDTHS;
  const serviceDays = Math.max(0, dayNumber(asOf) - dayNumber(start) - unpaidDays);
  const yearDays = rules.gratuity.yearDays;
  return toFils(fraction([serviceDays, rules.annualLeaveDays, HUNDREDTHS], [yearDays]));
}
