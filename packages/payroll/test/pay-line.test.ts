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
      fils: 19_500,
      days: 1.5,
    });
    expect(line.status).toBe('ready');
  });

  it('never reduces a salary below nothing', () => {
    const allUnpaid = datesOfMonth(MONTH).map((date): DayInput => ({
      date,
      kind: 'working',
      leavePaidBp: 0,
    }));
    expect(computePayLine(input({ days: allUnpaid }), RULES).grossFils).toBe(0);
  });

  it('pays calendar days out of 30 to a person who joins inside the month', () => {
    const line = computePayLine(input({ startDate: '2026-03-22' }), RULES);
    expect(part(line, 'basic')?.fils).toBe(100_000);
    expect(part(line, 'allowance_housing')?.fils).toBe(30_000);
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
