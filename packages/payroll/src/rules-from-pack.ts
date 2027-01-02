/**
 * Turns the entries of a labour rule pack into `PayRules` (ADR-0006). The caller does the lookup,
 * so this package knows no registry, date or jurisdiction. Units are converted here and nowhere
 * else, and the pins of the packs read travel with the figures.
 */
import { assertWhole, PayrollError } from './errors.js';
import { WHOLE_BP } from './money.js';
import type { LeaveTier, PayRules, RulePackPin } from './rules.js';

/** What a lookup must give for a key: the shape `@pm/rules` resolves to. */
export interface LookedUpRule {
  readonly value: { readonly type: string } & Readonly<Record<string, unknown>>;
  readonly pack: RulePackPin;
  /** Whether a professional has checked the source of this entry. */
  readonly verified: boolean;
}

/** Must throw for a key it does not have: there is no default for a statutory figure. */
export type RuleLookup = (key: string) => LookedUpRule;

const MINUTES_PER_HOUR = 60;
const MONTHS_PER_YEAR = 12;

/** Reads typed entries and remembers which packs they came from. */
function reader(lookup: RuleLookup) {
  const packs = new Map<string, RulePackPin>();
  let verified = true;
  const entry = (key: string, type: string): Readonly<Record<string, unknown>> => {
    const found = lookup(key);
    if (found.value.type !== type) throw new PayrollError(key, `must be of type ${type}`);
    packs.set(found.pack.content_hash, found.pack);
    verified &&= found.verified;
    return found.value;
  };
  const whole = (value: unknown, field: string): number => {
    assertWhole(value as number, field);
    return value as number;
  };
  const record = (key: string) => entry(key, 'parameters')['value'] as Record<string, unknown>;
  return {
    number: (key: string) => whole(entry(key, 'number')['value'], key),
    share: (key: string) => whole(entry(key, 'percentage_bp')['basis_points'], key),
    text: (key: string) => entry(key, 'string')['value'],
    parameter: (key: string, name: string) => record(key)[name],
    wholeParameter: (key: string, name: string) => whole(record(key)[name], `${key}.${name}`),
    packs: (): RulePackPin[] =>
      [...packs.values()].sort((a, b) => a.content_hash.localeCompare(b.content_hash)),
    verified: () => verified,
  };
}

type Reader = ReturnType<typeof reader>;

function minuteOfDay(value: unknown, field: string): number {
  const match = typeof value === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/u.exec(value) : null;
  if (!match) throw new PayrollError(field, 'must be a time such as 22:00');
  return Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]);
}

function payTiers(read: Reader, key: string): LeaveTier[] {
  return [
    { days: read.wholeParameter(key, 'full_pay_days'), paidBp: WHOLE_BP },
    { days: read.wholeParameter(key, 'half_pay_days'), paidBp: WHOLE_BP / 2 },
  ];
}

function timeRules(read: Reader) {
  const minutes = (key: string) => read.number(key) * MINUTES_PER_HOUR;
  const window = 'labour.overtime.night_window';
  const base = read.text('labour.restday.day_wage_base');
  if (base !== 'basic' && base !== 'wage') {
    throw new PayrollError('labour.restday.day_wage_base', 'must be basic or wage');
  }
  return {
    normalDailyMinutes: minutes('labour.hours.normal_daily'),
    ramadanReductionMinutes: minutes('labour.hours.ramadan_reduction'),
    overtimeDayBp: WHOLE_BP + read.share('labour.overtime.day_premium_bp'),
    overtimeNightBp: WHOLE_BP + read.share('labour.overtime.night_premium_bp'),
    nightWindow: {
      startMinute: minuteOfDay(read.parameter(window, 'from'), `${window}.from`),
      endMinute: minuteOfDay(read.parameter(window, 'to'), `${window}.to`),
    },
    maxDailyOvertimeMinutes: minutes('labour.overtime.max_daily'),
    maxThreeWeekMinutes: minutes('labour.hours.max_per_three_weeks'),
    restDayPremiumBp: read.share('labour.restday.premium_bp'),
    holidayPremiumBp: read.share('labour.holiday.premium_bp'),
    restDayWageBase: base,
  } as const;
}

function leaveRules(read: Reader) {
  return {
    annualLeaveDays: read.number('labour.leave.annual.days_per_year'),
    monthlyLeaveAccrualDays: read.number('labour.leave.annual.days_per_month_partial'),
    leaveAccrualAfterMonths: read.number('labour.leave.annual.partial_after_months'),
    annualLeaveAfterMonths: read.number('labour.leave.annual.full_after_months'),
    sickTiers: payTiers(read, 'labour.leave.sick.pay_tiers'),
    maternityTiers: payTiers(read, 'labour.leave.maternity.pay_tiers'),
  };
}

function endOfServiceAndDeductions(read: Reader) {
  return {
    gratuity: {
      minServiceYears: read.number('labour.eosb.min_service_years'),
      yearDays: read.number('labour.calendar.days_per_year'),
      tier1Years: read.number('labour.eosb.first_tier_years'),
      tier1Days: read.number('labour.eosb.days_per_year_first_five'),
      tier2Days: read.number('labour.eosb.days_per_year_after_five'),
      capMonths: read.number('labour.eosb.cap_wage_years') * MONTHS_PER_YEAR,
    },
    deductionLimits: {
      overpaymentBp: read.share('labour.deduction.overpayment_recovery_max_bp'),
      violationBp: read.share('labour.deduction.penalty_max_bp'),
      judgmentBp: read.share('labour.deduction.judgment_debt_max_bp'),
      damageDays: read.number('labour.deduction.damage_max_days_per_month'),
      totalBp: read.share('labour.deduction.total_max_bp'),
    },
  };
}

export function payRulesFrom(lookup: RuleLookup): PayRules {
  const read = reader(lookup);
  const figures = {
    ...timeRules(read),
    ...leaveRules(read),
    ...endOfServiceAndDeductions(read),
    monthDays: read.number('labour.calendar.days_per_month'),
  };
  // Read last, so that every entry above is counted.
  return { ...figures, rulePacks: read.packs(), verified: read.verified() };
}
