import { describe, expect, it } from 'vitest';
import {
  buildSalaryFile,
  computePayLine,
  datesOfMonth,
  type DayInput,
  type PayLineInput,
  type PayRules,
  salaryColumns,
  type SalaryFileEmployee,
  type SalaryFileInput,
  UNVERIFIED_LABEL,
} from '../src/index.js';
import { RULES } from './rules.fixture.js';

const MONTH = '2027-01';
/** 3,000.00 basic and 900.00 housing. */
const WAGE = { basicFils: 300_000, allowancesFils: { housing: 90_000 } };
const VERIFIED: PayRules = { ...RULES, verified: true };

const leaveMonth = (paidBp: number): DayInput[] =>
  datesOfMonth(MONTH).map((date) => ({ date, kind: 'working', leavePaidBp: paidBp }));

const payLine = (changes: Partial<PayLineInput> = {}, rules: PayRules = VERIFIED) =>
  computePayLine(
    {
      month: MONTH,
      startDate: '2026-01-01',
      wage: WAGE,
      contractDailyMinutes: 480,
      shiftWorker: false,
      ramadan: [],
      days: leaveMonth(10_000),
      deductions: [],
      ...changes,
    },
    rules,
  );

const person = (changes: Partial<SalaryFileEmployee> = {}): SalaryFileEmployee => ({
  ref: 'p1',
  labourCardId: '00000000000001',
  routingCode: '000000001',
  account: 'AE000000000000000000001',
  payStart: '2027-01-01',
  payEnd: '2027-01-31',
  line: payLine(),
  ...changes,
});

const input = (changes: Partial<SalaryFileInput> = {}): SalaryFileInput => ({
  employerId: '0000000000001',
  employerRoutingCode: '000000002',
  month: MONTH,
  createdOn: '2027-02-01',
  createdAt: '0930',
  projectZones: [{ level: 'emirate' }],
  employees: [person()],
  ...changes,
});

const made = (given: SalaryFileInput) => {
  const result = buildSalaryFile(given);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.file;
};
const problemsOf = (given: SalaryFileInput) => {
  const result = buildSalaryFile(given);
  return result.ok ? [] : result.problems;
};

describe('the salary file', () => {
  it('holds a detail, a variable and a control record', () => {
    expect(made(input()).content).toBe(
      [
        'EDR,00000000000001,000000001,AE000000000000000000001,2027-01-01,2027-01-31,31,3000.00,900.00,0',
        'EVP,00000000000001,000000001,900.00,0.00,0.00,0.00,0.00,0.00,0.00',
        'SCR,0000000000001,000000002,2027-02-01,0930,012027,1,3900.00,AED,',
        '',
      ].join('\r\n'),
    );
  });

  it('puts every detail record before the variable ones and adds the total up', () => {
    const second = person({
      ref: 'p2',
      labourCardId: '00000000000002',
      line: payLine({ wage: { basicFils: 100_005, allowancesFils: {} } }),
    });
    const file = made(input({ employees: [person(), second] }));

    expect(file.content.split('\r\n').map((line) => line.slice(0, 3))).toEqual([
      'EDR',
      'EDR',
      'EVP',
      'SCR',
      '',
    ]);
    expect(file.totalFils).toBe(490_005);
    expect(file.content).toContain(',2,4900.05,AED,');
  });

  it('is labelled when any line comes from unchecked rules', () => {
    const unchecked = person({ line: payLine({}, RULES) });

    const file = made(input({ employees: [unchecked] }));

    expect(file.rulesVerified).toBe(false);
    expect(file.content.startsWith(`${UNVERIFIED_LABEL}\r\n`)).toBe(true);
    expect(made(input()).content).not.toContain(UNVERIFIED_LABEL);
  });

  it('is labelled when only one of its lines comes from unchecked rules', () => {
    const unchecked = person({
      ref: 'p2',
      labourCardId: '00000000000002',
      line: payLine({}, RULES),
    });

    const file = made(input({ employees: [person(), unchecked] }));

    expect(file.rulesVerified).toBe(false);
    expect(file.content.startsWith(`${UNVERIFIED_LABEL}\r\n`)).toBe(true);
  });

  it('takes reductions off the basic wage first and writes no negative amount', () => {
    const line = payLine({
      deductions: [{ id: 'd', basis: 'loan', fils: 195_000, hasEvidence: true }],
      wage: { basicFils: 100_000, allowancesFils: { housing: 290_000 } },
    });

    const columns = salaryColumns(line);

    expect([columns.fixedFils, columns.variableFils.housing]).toEqual([0, 195_000]);
  });

  it('writes what is left of a month with unpaid days, and that total', () => {
    const days = leaveMonth(10_000).map((day, index) =>
      index < 2 ? { ...day, leavePaidBp: 0 } : day,
    );

    const file = made(input({ employees: [person({ line: payLine({ days }) })] }));

    // 3,900.00 for 29 of 31 days is 3,648.39; the 251.61 that is not paid comes off the basic.
    expect(file.content.split('\r\n')).toEqual([
      'EDR,00000000000001,000000001,AE000000000000000000001,2027-01-01,2027-01-31,31,2748.39,900.00,2',
      'EVP,00000000000001,000000001,900.00,0.00,0.00,0.00,0.00,0.00,0.00',
      'SCR,0000000000001,000000002,2027-02-01,0930,012027,1,3648.39,AED,',
      '',
    ]);
    expect(file.totalFils).toBe(364_839);
  });

  it('writes half a day of unpaid leave as a whole day', () => {
    const days = leaveMonth(10_000).map((day, index) =>
      index === 0 ? { ...day, leavePaidBp: 5000 } : day,
    );

    const file = made(input({ employees: [person({ line: payLine({ days }) })] }));

    expect(file.content.split('\r\n')[0]?.split(',').at(-1)).toBe('1');
  });

  it.each([
    ['2027-02', '2027-02-01', '2027-02-28', '28'],
    ['2028-02', '2028-02-01', '2028-02-29', '29'],
    ['2027-04', '2027-04-11', '2027-04-30', '20'],
  ])('counts the days of the pay period in %s', (month, payStart, payEnd, count) => {
    const days = datesOfMonth(month).map((date): DayInput => ({
      date,
      kind: 'working',
      leavePaidBp: 10_000,
    }));
    const employee = person({ payStart, payEnd, line: payLine({ month, days }) });

    const file = made(input({ month, employees: [employee] }));

    expect(file.content.split('\r\n')[0]?.split(',')[6]).toBe(count);
  });

  it('refuses a pay period that ends before it starts', () => {
    const backwards = person({ payStart: '2027-01-20', payEnd: '2027-01-10' });

    expect(problemsOf(input({ employees: [backwards] }))).toEqual([
      { code: 'field_invalid', field: 'payEnd', ref: 'p1' },
    ]);
  });

  it('refuses a line worked out for another month', () => {
    const employee = person({ payStart: '2027-02-01', payEnd: '2027-02-28' });

    expect(problemsOf(input({ month: '2027-02', employees: [employee] }))).toEqual([
      { code: 'line_of_another_month', ref: 'p1' },
    ]);
  });

  it('refuses a line whose parts do not add up to what is to be paid', () => {
    const line = { ...payLine(), netFils: 1 };

    expect(() => salaryColumns(line)).toThrow('do not add up');
  });

  it('counts the unpaid days of the period', () => {
    const days = leaveMonth(10_000).map((day, index) =>
      index < 2 ? { ...day, leavePaidBp: 0 } : day,
    );

    const file = made(input({ employees: [person({ line: payLine({ days }) })] }));

    expect(file.content.split('\r\n')[0]?.split(',').at(-1)).toBe('2');
  });

  it.each(['difc', 'adgm'])('is refused for a project in %s', (code) => {
    const zones = [{ level: 'emirate' }, { level: 'free_zone', code }] as const;

    expect(problemsOf(input({ projectZones: zones }))).toEqual([{ code: 'zone_not_supported' }]);
  });

  it('is made for a free zone that has no employment law of its own', () => {
    expect(problemsOf(input({ projectZones: [{ level: 'free_zone', code: 'dda' }] }))).toEqual([]);
  });

  it.each([
    ['labourCardId', { labourCardId: '123' }],
    ['routingCode', { routingCode: '12345678' }],
    ['account', { account: 'AE00,1' }],
    ['payStart', { payStart: '2026-12-31' }],
    ['payEnd', { payEnd: '2027-02-01' }],
  ])('names the person and the field that is wrong: %s', (field, change) => {
    expect(problemsOf(input({ employees: [person(change)] }))).toEqual([
      { code: 'field_invalid', field, ref: 'p1' },
    ]);
  });

  it('refuses a file that names no project', () => {
    expect(problemsOf(input({ projectZones: [] }))).toEqual([
      { code: 'field_invalid', field: 'projectZones' },
    ]);
  });

  it.each(['2027-02-30', '01-02-2027'])('refuses %s as the day it is made', (createdOn) => {
    expect(problemsOf(input({ createdOn }))).toEqual([
      { code: 'field_invalid', field: 'createdOn' },
    ]);
  });

  it('refuses a reference that would add a record', () => {
    expect(problemsOf(input({ reference: 'a\r\nSCR' }))).toEqual([
      { code: 'field_invalid', field: 'reference' },
    ]);
  });

  it('gives every reason at once', () => {
    const blocked = person({ line: payLine({ days: [] }) });
    const empty = person({ ref: 'p2', line: payLine({ days: leaveMonth(0) }) });

    expect(problemsOf(input({ employees: [blocked, empty] }))).toEqual([
      { code: 'line_not_ready', ref: 'p1' },
      { code: 'nothing_to_pay', ref: 'p2' },
      { code: 'duplicate_person', ref: 'p2' },
    ]);
    expect(problemsOf(input({ employees: [] }))).toEqual([{ code: 'no_employees' }]);
  });
});
