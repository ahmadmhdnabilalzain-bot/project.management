import { describe, expect, it } from 'vitest';
import {
  addMonths,
  checkDeductions,
  dateOfDayNumber,
  dayNumber,
  earnedLeaveHundredths,
  gratuity,
  sickPaidBp,
  tieredPaidBp,
  uaeMinute,
} from '../src/index.js';
import { RULES } from './rules.fixture.js';

const START = '2021-01-01';
const BASIC = 300_000;
const WAGE = { periodFils: BASIC, monthlyFils: BASIC };
const afterDays = (days: number): string => dateOfDayNumber(dayNumber(START) + days - 1);
const service = (days: number, unpaidDays = 0) =>
  gratuity({ startDate: START, endDate: afterDays(days), unpaidDays, lastBasicFils: BASIC }, RULES);

describe('gratuity', () => {
  it('pays 13,500 AED for six years on 3,000 AED basic (AC-17)', () => {
    expect(service(6 * 365)).toMatchObject({ amountFils: 1_350_000, capped: false });
  });

  it('pays nothing under one year (AC-18) and from the first full year', () => {
    expect(service(364)).toMatchObject({ amountFils: 0, belowMinimumService: true });
    expect(service(365)).toMatchObject({ amountFils: 210_000, belowMinimumService: false });
  });

  it('leaves unpaid days out of the service', () => {
    expect(service(380, 20)).toMatchObject({ serviceDays: 360, amountFils: 0 });
  });

  it('stops at 24 months of basic wage', () => {
    expect(service(40 * 365)).toMatchObject({ amountFils: 24 * BASIC, capped: true });
  });

  it('refuses a service that ends before it starts', () => {
    expect(() => service(0)).toThrow('PAYROLL_INPUT_INVALID');
    expect(() => service(10, 11)).toThrow('PAYROLL_INPUT_INVALID');
  });
});

describe('leave', () => {
  it('pays 15 of 40 sick days in full and 25 at half (AC-19)', () => {
    const shares = Array.from({ length: 40 }, (_, index) => sickPaidBp(index + 1, false, RULES));
    expect(shares.filter((bp) => bp === 10_000)).toHaveLength(15);
    expect(shares.filter((bp) => bp === 5000)).toHaveLength(25);
  });

  it('counts sick days from 1, in probation or not', () => {
    expect(() => sickPaidBp(0, false, RULES)).toThrow('PAYROLL_INPUT_INVALID');
    expect(() => tieredPaidBp(0, RULES.maternityTiers)).toThrow('PAYROLL_INPUT_INVALID');
  });

  it('pays no sick day beyond the tiers or in probation', () => {
    expect(sickPaidBp(46, false, RULES)).toBe(0);
    expect(sickPaidBp(1, true, RULES)).toBe(0);
    expect(tieredPaidBp(46, RULES.maternityTiers)).toBe(5000);
  });

  it.each([
    ['2021-07-01', 0, 0],
    ['2021-07-02', 0, 1200],
    ['2021-12-31', 0, 2200],
    ['2022-01-01', 0, 3000],
    ['2022-01-01', 73, 1800],
    ['2022-03-15', 73, 3000],
    ['2021-08-01', 60, 0],
  ])('has earned by %s with %i unpaid days: %i hundredths', (asOf, unpaid, earned) => {
    expect(earnedLeaveHundredths(START, asOf, unpaid, RULES)).toBe(earned);
  });
});

describe('checkDeductions', () => {
  const deduction = { id: 'x', basis: 'damage', fils: 60_000, hasEvidence: true } as const;

  it('blocks six days of damage and a deduction without its paper', () => {
    expect(checkDeductions([{ ...deduction, hasEvidence: false }], WAGE, RULES)).toEqual([
      { rule: 'evidence_missing', deductionId: 'x' },
      { rule: 'over_basis_limit', basis: 'damage', limitFils: 50_000 },
    ]);
  });

  it('lets alimony pass a quarter while the total stays within half', () => {
    expect(
      checkDeductions([{ ...deduction, basis: 'alimony', fils: 140_000 }], WAGE, RULES),
    ).toEqual([]);
  });
});

describe('dates', () => {
  it('ends a month that is too short on its last day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
  });

  it('refuses what is not a date or a time', () => {
    expect(() => dayNumber('2026-02-30')).toThrow('PAYROLL_INPUT_INVALID');
    expect(() => uaeMinute('yesterday')).toThrow('PAYROLL_INPUT_INVALID');
  });
});
