import { addDays, addMonths, dayNumber, type IsoDate } from './dates.js';
import { assertWhole, PayrollError } from './errors.js';
import { fraction, toFils } from './money.js';
import type { LeaveTier, PayRules } from './rules.js';

const HUNDREDTHS = 100;

// `toFils` is the package's half-up rounding; here it rounds hundredths of a day.

/** The paid share of the `dayNumberInYear`-th day of a tiered leave, counted from 1. */
export function tieredPaidBp(dayNumberInYear: number, tiers: readonly LeaveTier[]): number {
  assertWhole(dayNumberInYear, 'dayNumberInYear');
  if (dayNumberInYear === 0) throw new PayrollError('dayNumberInYear', 'counts from 1');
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
 * Annual leave earned from `start` to `asOf`, in hundredths of a day (design §6): nothing for the
 * first months, then days a month, then the yearly days pro rata. Unpaid days are taken off the
 * service before the band is chosen (spec 06 R-32).
 */
export function earnedLeaveHundredths(
  start: IsoDate,
  asOf: IsoDate,
  unpaidDays: number,
  rules: PayRules,
): number {
  assertWhole(unpaidDays, 'unpaidDays');
  const servedUpTo = addDays(asOf, -unpaidDays);
  if (servedUpTo <= addMonths(start, rules.leaveAccrualAfterMonths)) return 0;
  const months = completedMonths(start, servedUpTo);
  if (months < rules.annualLeaveAfterMonths) {
    return months * rules.monthlyLeaveAccrualDays * HUNDREDTHS;
  }
  const serviceDays = dayNumber(servedUpTo) - dayNumber(start);
  const yearDays = rules.gratuity.yearDays;
  return toFils(fraction([serviceDays, rules.annualLeaveDays, HUNDREDTHS], [yearDays]));
}
