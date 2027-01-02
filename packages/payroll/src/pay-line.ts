import { classifyTime, limitWarnings, type LimitWarning, normalMinutesFor } from './classify.js';
import { type DateRange, datesOfMonth, type IsoDate } from './dates.js';
import { checkDeductions, type Deduction, type DeductionViolation } from './deductions.js';
import { assertWhole, PayrollError } from './errors.js';
import { add, type Fraction, fraction, toFils, WHOLE_BP, ZERO } from './money.js';
import type { PayRules, RulePackPin } from './rules.js';
import type { WorkDay } from './work-days.js';

/** The allowance columns of the salary file (spec 06 §10.1). */
export const ALLOWANCE_KINDS = ['housing', 'conveyance', 'medical', 'passage', 'other'] as const;
export type AllowanceKind = (typeof ALLOWANCE_KINDS)[number];

export interface Wage {
  readonly basicFils: number;
  readonly allowancesFils: Partial<Readonly<Record<AllowanceKind, number>>>;
}

export interface DayInput {
  readonly date: IsoDate;
  /** From the person's rest day and the company's holiday calendar. */
  readonly kind: 'working' | 'rest_day' | 'public_holiday';
  readonly work?: WorkDay;
  /** Set when the person is on leave: the paid share of the day. */
  readonly leavePaidBp?: number;
  /** A person has confirmed an absence without leave: the day is not paid. */
  readonly absenceConfirmed?: boolean;
  /** What a worked rest day or holiday earns. Chosen by HR, never assumed. */
  readonly restDayChoice?: 'pay' | 'substitute_day';
}

export interface PayLineInput {
  /** `YYYY-MM`. */
  readonly month: string;
  readonly startDate: IsoDate;
  readonly endDate?: IsoDate;
  readonly wage: Wage;
  readonly contractDailyMinutes: number;
  readonly shiftWorker: boolean;
  /** Ramadan dates that touch the month; `null` while the dates are not entered. */
  readonly ramadan: readonly DateRange[] | null;
  /** One entry for every employed date of the month. */
  readonly days: readonly DayInput[];
  /** Work of the 20 days before the month, for the three-week limit. */
  readonly earlierDays?: readonly { readonly date: IsoDate; readonly workedMinutes: number }[];
  readonly deductions: readonly Deduction[];
}

export type PayPartCode =
  | 'basic'
  | `allowance_${AllowanceKind}`
  | 'unpaid_time'
  | 'overtime_day'
  | 'overtime_night'
  | 'rest_day'
  | 'public_holiday';

export interface PayPart {
  readonly code: PayPartCode;
  /** The salary file takes no negative amounts: a reduction says so here. */
  readonly effect: 'earning' | 'reduction';
  readonly fils: number;
  readonly minutes?: number;
  readonly days?: number;
}

export type PayBlocker =
  | {
      readonly reason:
        | 'day_missing'
        | 'day_unaccounted'
        | 'day_needs_review'
        | 'leave_and_work'
        | 'rest_day_choice';
      readonly date: IsoDate;
    }
  | { readonly reason: 'ramadan_dates_missing' }
  | { readonly reason: 'deduction'; readonly violation: DeductionViolation };

export type PayWarning =
  | LimitWarning
  | { readonly limit: 'night_on_rest_day'; readonly date: IsoDate; readonly minutes: number };

export interface PayLine {
  /** The month the line was worked out for, `YYYY-MM`. */
  readonly month: string;
  /** Pins of the rule packs the figures came from. */
  readonly rulePacks: readonly RulePackPin[];
  /** Shown wherever the figures are: false while any rule behind them is unchecked. */
  readonly rulesVerified: boolean;
  readonly status: 'ready' | 'blocked';
  readonly blockers: readonly PayBlocker[];
  readonly warnings: readonly PayWarning[];
  readonly parts: readonly PayPart[];
  readonly grossFils: number;
  readonly deductionFils: number;
  /** `null` while a deduction breaks a limit: nothing is cut to fit. */
  readonly netFils: number | null;
}

interface Bucket {
  amount: Fraction;
  minutes: number;
  days: number;
}

const bucket = (): Bucket => ({ amount: ZERO, minutes: 0, days: 0 });

interface Totals {
  readonly overtimeDay: Bucket;
  readonly overtimeNight: Bucket;
  readonly restDay: Bucket;
  readonly publicHoliday: Bucket;
  unpaidBp: number;
  readonly blockers: PayBlocker[];
  readonly warnings: PayWarning[];
  readonly worked: { date: IsoDate; workedMinutes: number; overtimeMinutes: number }[];
}

function monthlyWage({ basicFils, allowancesFils }: Wage): number {
  assertWhole(basicFils, 'wage.basicFils');
  return ALLOWANCE_KINDS.reduce((total, kind) => {
    const fils = allowancesFils[kind] ?? 0;
    assertWhole(fils, `wage.allowancesFils.${kind}`);
    return total + fils;
  }, basicFils);
}

function paidShare(bp: number): number {
  assertWhole(bp, 'days.leavePaidBp');
  if (bp > WHOLE_BP) throw new PayrollError('days.leavePaidBp', 'is more than a whole day');
  return bp;
}

/** A day without work: paid leave, an unpaid absence, a day off, or a gap nobody has explained. */
function addDayOff(day: DayInput, totals: Totals): void {
  if (day.leavePaidBp !== undefined) totals.unpaidBp += WHOLE_BP - paidShare(day.leavePaidBp);
  else if (day.kind !== 'working') return;
  else if (day.absenceConfirmed) totals.unpaidBp += WHOLE_BP;
  else totals.blockers.push({ reason: 'day_unaccounted', date: day.date });
}

function addOvertime(
  target: Bucket,
  minutes: number,
  multiplierBp: number,
  dayMinutes: number,
  basicFils: number,
  rules: PayRules,
): void {
  target.minutes += minutes;
  target.amount = add(
    target.amount,
    fraction([minutes, basicFils, multiplierBp], [rules.monthDays, dayMinutes, WHOLE_BP]),
  );
}

/** A worked rest day or holiday earns a day wage and a premium, unless a day off replaces it. */
function addRestDay(day: DayInput, input: PayLineInput, rules: PayRules, totals: Totals): void {
  if (day.restDayChoice === undefined) {
    totals.blockers.push({ reason: 'rest_day_choice', date: day.date });
    return;
  }
  if (day.restDayChoice === 'substitute_day') return;
  const holiday = day.kind === 'public_holiday';
  const target = holiday ? totals.publicHoliday : totals.restDay;
  const premiumBp = holiday ? rules.holidayPremiumBp : rules.restDayPremiumBp;
  const { basicFils } = input.wage;
  const dayWage = rules.restDayWageBase === 'basic' ? basicFils : monthlyWage(input.wage);
  target.days += 1;
  target.amount = add(
    target.amount,
    add(
      fraction([dayWage], [rules.monthDays]),
      fraction([basicFils, premiumBp], [rules.monthDays, WHOLE_BP]),
    ),
  );
}

function addWorkedDay(
  day: DayInput,
  work: WorkDay,
  input: PayLineInput,
  rules: PayRules,
  totals: Totals,
): void {
  if (work.date !== day.date) throw new PayrollError('days', 'carry the work of another date');
  if (work.needsReview) totals.blockers.push({ reason: 'day_needs_review', date: day.date });
  if (day.leavePaidBp !== undefined) {
    totals.blockers.push({ reason: 'leave_and_work', date: day.date });
  }
  const normal = normalMinutesFor(day.date, input.contractDailyMinutes, input.ramadan ?? [], rules);
  if (normal === 0) throw new PayrollError('contractDailyMinutes', 'leaves no normal time');
  const time = classifyTime(work, normal, input.shiftWorker, rules);
  const { basicFils } = input.wage;
  addOvertime(
    totals.overtimeDay,
    time.dayOvertimeMinutes,
    rules.overtimeDayBp,
    normal,
    basicFils,
    rules,
  );
  addOvertime(
    totals.overtimeNight,
    time.nightOvertimeMinutes,
    rules.overtimeNightBp,
    normal,
    basicFils,
    rules,
  );
  totals.worked.push({
    date: day.date,
    workedMinutes: work.workedMinutes,
    overtimeMinutes: time.dayOvertimeMinutes + time.nightOvertimeMinutes,
  });
  if (day.kind === 'working') return;
  addRestDay(day, input, rules, totals);
  if (time.nightOvertimeMinutes > 0) {
    totals.warnings.push({
      limit: 'night_on_rest_day',
      date: day.date,
      minutes: time.nightOvertimeMinutes,
    });
  }
}

function readDays(input: PayLineInput, employed: readonly IsoDate[], rules: PayRules): Totals {
  const totals: Totals = {
    overtimeDay: bucket(),
    overtimeNight: bucket(),
    restDay: bucket(),
    publicHoliday: bucket(),
    unpaidBp: 0,
    blockers: input.ramadan === null ? [{ reason: 'ramadan_dates_missing' }] : [],
    warnings: [],
    worked: [],
  };
  const byDate = new Map(input.days.map((day) => [day.date, day]));
  if (byDate.size !== input.days.length) throw new PayrollError('days', 'name a date twice');
  for (const date of employed) {
    const day = byDate.get(date);
    if (day === undefined) totals.blockers.push({ reason: 'day_missing', date });
    else if (day.work === undefined || (day.work.workedMinutes === 0 && !day.work.needsReview)) {
      addDayOff(day, totals);
    } else addWorkedDay(day, day.work, input, rules, totals);
  }
  return totals;
}

/**
 * Salary for the employed days: the wage × days ÷ the days of that month (design §5). Each column
 * is rounded on the running total, so the parts add up to the rounded share of the whole wage.
 */
function salaryParts(wage: Wage, employedDays: number, monthLength: number): PayPart[] {
  const columns: [PayPartCode, number][] = [
    ['basic', wage.basicFils],
    ...ALLOWANCE_KINDS.filter((kind) => (wage.allowancesFils[kind] ?? 0) > 0).map(
      (kind): [PayPartCode, number] => [`allowance_${kind}`, wage.allowancesFils[kind] ?? 0],
    ),
  ];
  let monthly = 0;
  let shared = 0;
  return columns.map(([code, fils]) => {
    monthly += fils;
    const upTo = toFils(fraction([monthly, employedDays], [monthLength]));
    const part: PayPart = { code, effect: 'earning', fils: upTo - shared };
    shared = upTo;
    return part;
  });
}

const total = (parts: readonly PayPart[]): number =>
  parts.reduce((sum, part) => sum + (part.effect === 'earning' ? part.fils : -part.fils), 0);

/** One person's pay for one month, with every part and every reason that it cannot be paid yet. */
export function computePayLine(input: PayLineInput, rules: PayRules): PayLine {
  const wage = monthlyWage(input.wage);
  const month = datesOfMonth(input.month);
  const employed = month.filter(
    (date) => date >= input.startDate && (input.endDate === undefined || date <= input.endDate),
  );
  if (employed.length === 0) throw new PayrollError('month', 'has no day of this employment');
  const totals = readDays(input, employed, rules);

  const salary = salaryParts(input.wage, employed.length, month.length);
  // The wage of the paid days is rounded once; the unpaid part is what it leaves of the salary.
  const paidBpDays = employed.length * WHOLE_BP - totals.unpaidBp;
  const periodWage = toFils(fraction([wage, paidBpDays], [month.length, WHOLE_BP]));
  const unpaid = total(salary) - periodWage;
  const parts = [...salary];
  if (unpaid > 0) {
    parts.push({
      code: 'unpaid_time',
      effect: 'reduction',
      fils: unpaid,
      days: totals.unpaidBp / WHOLE_BP,
    });
  }
  const extras: [PayPartCode, Bucket][] = [
    ['overtime_day', totals.overtimeDay],
    ['overtime_night', totals.overtimeNight],
    ['rest_day', totals.restDay],
    ['public_holiday', totals.publicHoliday],
  ];
  for (const [code, { amount, minutes, days }] of extras) {
    const fils = toFils(amount);
    if (fils === 0) continue;
    parts.push({ code, effect: 'earning', fils, ...(minutes > 0 ? { minutes } : { days }) });
  }

  const violations = checkDeductions(
    input.deductions,
    { periodFils: periodWage, monthlyFils: wage },
    rules,
  );
  const deductionFils = input.deductions.reduce((sum, { fils }) => sum + fils, 0);
  const grossFils = total(parts);
  const blockers: PayBlocker[] = [
    ...totals.blockers,
    ...violations.map((violation) => ({ reason: 'deduction' as const, violation })),
  ];
  const inMonth = new Set(totals.worked.map(({ date }) => date));
  const limits = limitWarnings(
    [...(input.earlierDays ?? []).map((day) => ({ ...day, overtimeMinutes: 0 })), ...totals.worked],
    rules,
  ).filter(({ date }) => inMonth.has(date));

  return {
    month: input.month,
    rulePacks: rules.rulePacks,
    rulesVerified: rules.verified,
    status: blockers.length === 0 ? 'ready' : 'blocked',
    blockers,
    warnings: [...totals.warnings, ...limits],
    parts,
    grossFils,
    deductionFils,
    netFils: violations.length === 0 ? grossFils - deductionFils : null,
  };
}
