import { describe, expect, it } from 'vitest';
import {
  computePayLine,
  datesOfMonth,
  type DayInput,
  type PayLineInput,
  toWorkDay,
} from '../src/index.js';
import { RULES } from './rules.fixture.js';

const MONTH = '2026-03';
/** A day with no time on it. */
const OFF = toWorkDay('2026-03-02', []);
const OFF_ELSEWHERE = toWorkDay('2026-03-05', [{ start: 420, end: 900 }]);
const BASIC = 300_000;
const HOUSING = 90_000;

const worked = (date: string, startHour: number, endHour: number) =>
  toWorkDay(date, [{ start: startHour * 60, end: endHour * 60 }]);

/** Every date worked for eight hours, except Sundays, then `changes` by date. */
const days = (changes: Record<string, Partial<DayInput>> = {}): DayInput[] =>
  datesOfMonth(MONTH).map((date) => {
    const sunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
    const day: DayInput = sunday
      ? { date, kind: 'rest_day' }
      : { date, kind: 'working', work: worked(date, 7, 15) };
    return { ...day, ...changes[date] };
  });

const input = (changes: Partial<PayLineInput> = {}): PayLineInput => ({
  month: MONTH,
  startDate: '2024-01-01',
  wage: { basicFils: BASIC, allowancesFils: { housing: HOUSING } },
  contractDailyMinutes: 480,
  shiftWorker: false,
  ramadan: [],
  days: days(),
  deductions: [],
  ...changes,
});

const part = (line: ReturnType<typeof computePayLine>, code: string) =>
  line.parts.find((candidate) => candidate.code === code);

describe('computePayLine', () => {
  it('pays a plain month in full', () => {
    const line = computePayLine(input(), RULES);
    expect(line).toMatchObject({
      status: 'ready',
      blockers: [],
      warnings: [],
      grossFils: BASIC + HOUSING,
      netFils: BASIC + HOUSING,
    });
  });

  it('pays two hours of day overtime on the basic wage (AC-14)', () => {
    const line = computePayLine(
      input({ days: days({ '2026-03-02': { work: worked('2026-03-02', 7, 17) } }) }),
      RULES,
    );
    expect(part(line, 'overtime_day')).toMatchObject({ fils: 3125, minutes: 120 });
  });

  it('pays two hours of night overtime at the night rate (AC-15)', () => {
    const line = computePayLine(
      input({ days: days({ '2026-03-02': { work: worked('2026-03-02', 15, 25) } }) }),
      RULES,
    );
    expect(part(line, 'overtime_night')).toMatchObject({ fils: 3750, minutes: 120 });
  });

  it('rounds the month once, not each day', () => {
    const twelveMinutes = (date: string) => toWorkDay(date, [{ start: 420, end: 912 }]);
    const changes = Object.fromEntries(
      ['2026-03-02', '2026-03-03', '2026-03-04'].map((date) => [
        date,
        { work: twelveMinutes(date) },
      ]),
    );
    const line = computePayLine(input({ days: days(changes) }), RULES);
    // 36 minutes at 1.25 are 937.5 fils; three days rounded one by one would give 939.
    expect(part(line, 'overtime_day')?.fils).toBe(938);
  });

  it.each([
    ['rest_day', 'basic', 15_000],
    ['rest_day', 'wage', 18_000],
    ['public_holiday', 'basic', 15_000],
  ] as const)('pays a worked %s on the %s base', (kind, restDayWageBase, fils) => {
    const line = computePayLine(
      input({
        days: days({
          '2026-03-01': { kind, work: worked('2026-03-01', 7, 15), restDayChoice: 'pay' },
        }),
      }),
      { ...RULES, restDayWageBase },
    );
    expect(part(line, kind)).toMatchObject({ fils, days: 1 });
  });

  it('pays nothing extra for a rest day swapped for a day off', () => {
    const line = computePayLine(
      input({
        days: days({
          '2026-03-01': { work: worked('2026-03-01', 7, 15), restDayChoice: 'substitute_day' },
        }),
      }),
      RULES,
    );
    expect(line).toMatchObject({ status: 'ready', grossFils: BASIC + HOUSING });
  });

  it('warns where night overtime falls on a rest day', () => {
    const line = computePayLine(
      input({
        days: days({
          '2026-03-01': { work: worked('2026-03-01', 15, 25), restDayChoice: 'pay' },
        }),
      }),
      RULES,
    );
    expect(line.warnings).toContainEqual({
      limit: 'night_on_rest_day',
      date: '2026-03-01',
      minutes: 120,
    });
  });

  it('takes unpaid time off the whole wage', () => {
    const line = computePayLine(
      input({
        days: days({
          '2026-03-02': { work: OFF, absenceConfirmed: true },
          '2026-03-03': { work: OFF, leavePaidBp: 5000 },
        }),
      }),
      RULES,
    );
    expect(part(line, 'unpaid_time')).toEqual({
      code: 'unpaid_time',
      effect: 'reduction',
      fils: 18_871,
      days: 1.5,
    });
    expect(line.status).toBe('ready');
  });

  it('pays the days of a joiner over the days of that month, and the parts add up', () => {
    const line = computePayLine(input({ startDate: '2026-03-22' }), RULES);
    // 10 of 31 days of 3,900.00.
    expect(line.grossFils).toBe(125_806);
    expect(part(line, 'basic')?.fils).toBe(96_774);
    expect(part(line, 'allowance_housing')?.fils).toBe(29_032);
  });

  it('refuses a paid share above a whole day', () => {
    const over = days({ '2026-03-02': { work: OFF, leavePaidBp: 10_001 } });
    expect(() => computePayLine(input({ days: over }), RULES)).toThrow('PAYROLL_INPUT_INVALID');
  });

  it('takes the daily wage of the damage limit from the whole month, the rest from the period', () => {
    const deductions = [
      { id: 'damage', basis: 'damage', fils: 65_000, hasEvidence: true },
      { id: 'fine', basis: 'violation_fine', fils: 6291, hasEvidence: true },
    ] as const;
    const line = computePayLine(input({ startDate: '2026-03-22', deductions }), RULES);
    // Five days of 3,900.00 ÷ 30 are 650.00; 5% of the period's 1,258.06 are 62.90.
    expect(line.blockers).toEqual([
      {
        reason: 'deduction',
        violation: { rule: 'over_basis_limit', basis: 'violation_fine', limitFils: 6290 },
      },
      { reason: 'deduction', violation: { rule: 'over_total_limit', limitFils: 62_903 } },
    ]);
  });

  it.each([
    ['day_unaccounted', { work: OFF }],
    ['day_needs_review', { work: toWorkDay('2026-03-02', [], ['in_without_out']) }],
    ['leave_and_work', { leavePaidBp: 10_000 }],
  ])('blocks the line: %s', (reason, change) => {
    const line = computePayLine(input({ days: days({ '2026-03-02': change }) }), RULES);
    expect(line).toMatchObject({ status: 'blocked', blockers: [{ reason, date: '2026-03-02' }] });
  });

  it('blocks on a missing day, an unchosen rest day and missing Ramadan dates', () => {
    const withoutSecond = days({
      '2026-03-01': { work: worked('2026-03-01', 7, 15) },
    }).filter(({ date }) => date !== '2026-03-02');
    const line = computePayLine(input({ days: withoutSecond, ramadan: null }), RULES);
    expect(line.blockers).toEqual([
      { reason: 'ramadan_dates_missing' },
      { reason: 'rest_day_choice', date: '2026-03-01' },
      { reason: 'day_missing', date: '2026-03-02' },
    ]);
  });

  it('blocks deductions over the limit and gives no net figure (AC-22)', () => {
    const deduction = (id: string, basis: 'overpayment' | 'judgment', fils: number) => ({
      id,
      basis,
      fils,
      hasEvidence: true,
    });
    const line = computePayLine(
      input({
        wage: { basicFils: BASIC, allowancesFils: {} },
        deductions: [
          deduction('a', 'overpayment', 60_000),
          { id: 'b', basis: 'violation_fine', fils: 15_000, hasEvidence: true },
          { id: 'c', basis: 'damage', fils: 50_000, hasEvidence: true },
          deduction('d', 'judgment', 75_000),
        ],
      }),
      RULES,
    );
    expect(line).toMatchObject({ status: 'blocked', deductionFils: 200_000, netFils: null });
    expect(line.blockers).toEqual([
      { reason: 'deduction', violation: { rule: 'over_total_limit', limitFils: 150_000 } },
    ]);
  });

  it.each([
    ['the work of another date', { days: days({ '2026-03-02': { work: OFF_ELSEWHERE } }) }],
    ['a date given twice', { days: [...days(), ...days()] }],
    ['a month before the employment', { startDate: '2027-01-01' }],
    [
      'a contract day that Ramadan uses up',
      {
        contractDailyMinutes: 120,
        ramadan: [{ from: '2026-03-01', to: '2026-03-31' }],
      },
    ],
  ])('refuses %s', (_name, change) => {
    expect(() => computePayLine(input(change), RULES)).toThrow('PAYROLL_INPUT_INVALID');
  });
});

describe.each([
  ['2027-02', 28],
  ['2028-02', 29],
  ['2027-04', 30],
  ['2027-01', 31],
])('paid days of %s, a month of %i days', (month, length) => {
  /** Paid leave on the first `paid` days, unpaid leave on the rest. */
  const gross = (paid: number): number => {
    const leave = datesOfMonth(month).map((date, index): DayInput => ({
      date,
      kind: 'working',
      leavePaidBp: index < paid ? 10_000 : 0,
    }));
    return computePayLine(input({ month, days: leave }), RULES).grossFils;
  };
  const all = Array.from({ length: length + 1 }, (_, paid) => gross(paid));

  it('gives nothing for no paid day and the full wage for every day', () => {
    expect([all[0], all[length]]).toEqual([0, BASIC + HOUSING]);
  });

  it('gives more for each further paid day', () => {
    expect(all.every((fils, paid) => paid === 0 || fils > (all[paid - 1] ?? 0))).toBe(true);
  });

  it('pays a joiner the same as unpaid days for the same days', () => {
    const joiner = input({
      month,
      startDate: `${month}-02`,
      days: datesOfMonth(month).map((date): DayInput => ({
        date,
        kind: 'working',
        leavePaidBp: 10_000,
      })),
    });
    expect(computePayLine(joiner, RULES).grossFils).toBe(all[length - 1]);
  });
});

describe('a rest day of ten hours', () => {
  it.each([
    ['07:00 to 17:00', 7, 17, { rest_day: 15_000, overtime_day: 3125 }],
    ['14:00 to midnight', 14, 24, { rest_day: 15_000, overtime_night: 3750 }],
  ])('%s gives one day wage and premium, and overtime (design §4)', (_name, from, to, extras) => {
    const line = computePayLine(
      input({
        days: days({
          '2026-03-01': { work: worked('2026-03-01', from, to), restDayChoice: 'pay' },
        }),
      }),
      RULES,
    );
    const paid = line.parts.filter(({ code }) => /^(rest_day|overtime_)/u.test(code));
    expect(Object.fromEntries(paid.map(({ code, fils }) => [code, fils]))).toEqual(extras);
  });
});
