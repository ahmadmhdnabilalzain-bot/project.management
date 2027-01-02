/**
 * The figures as read from the released pack, with golden vectors for that version (ADR-0006).
 * The pack's values are unverified: these tests prove the arithmetic and the wiring, not the law.
 */
import { createRuleRegistry, FEDERAL_LABOUR_PACK, federal } from '@pm/rules';
import { describe, expect, it } from 'vitest';
import {
  computePayLine,
  datesOfMonth,
  type DayInput,
  gratuity,
  PayrollError,
  payRulesFrom,
  type RuleLookup,
  toWorkDay,
} from '../src/index.js';
import { RULES } from './rules.fixture.js';

const registry = createRuleRegistry({ packs: [FEDERAL_LABOUR_PACK], context: 'non_production' });
const lookup: RuleLookup = (key) =>
  registry.resolve(key, { jurisdiction: federal, at: '2027-01-31' });

const PIN = {
  pack_id: 'federal-labour',
  version: '0.1.0',
  content_hash: FEDERAL_LABOUR_PACK.content_hash,
};
/** AED 3,000.00 a month. */
const BASIC_FILS = 300_000;

describe('the rules read from the federal pack', () => {
  it('gives the figures the calculations were written for, with the pin of the pack', () => {
    expect(payRulesFrom(lookup)).toEqual({ ...RULES, rulePacks: [PIN] });
  });

  it('uses every entry of the pack, so that none is released without effect', () => {
    const read = new Set<string>();
    payRulesFrom((key) => {
      read.add(key);
      return lookup(key);
    });

    expect(FEDERAL_LABOUR_PACK.rules.filter((rule) => !read.has(rule.key))).toEqual([]);
  });

  it('records every pack the figures came from', () => {
    const other = { pack_id: 'other', version: '1.0.0', content_hash: 'sha256:aaaa' };
    const mixed: RuleLookup = (key) =>
      key === 'labour.holiday.premium_bp' ? { ...lookup(key), pack: other } : lookup(key);

    expect(
      payRulesFrom(mixed)
        .rulePacks.map((pack) => pack.pack_id)
        .sort(),
    ).toEqual(['federal-labour', 'other']);
  });

  it.each([
    ['labour.hours.normal_daily', { type: 'string', value: '8' }],
    ['labour.hours.normal_daily', { type: 'number', value: 7.5 }],
    ['labour.restday.day_wage_base', { type: 'string', value: 'gross' }],
    ['labour.overtime.night_window', { type: 'parameters', value: { from: '24:00', to: '04:00' } }],
    ['labour.leave.sick.pay_tiers', { type: 'parameters', value: { full_pay_days: 15 } }],
  ])('refuses an entry of %s that it cannot read', (wrong, value) => {
    const broken: RuleLookup = (key) => (key === wrong ? { ...lookup(key), value } : lookup(key));

    expect(() => payRulesFrom(broken)).toThrow(PayrollError);
  });
});

describe('whether the figures are verified', () => {
  it('is false for the released pack', () => {
    expect(payRulesFrom(lookup).verified).toBe(false);
  });

  it('is true only when every entry read is verified', () => {
    const checked: RuleLookup = (key) => ({ ...lookup(key), verified: true });
    const oneUnchecked: RuleLookup = (key) => ({
      ...lookup(key),
      verified: key !== 'labour.holiday.premium_bp',
    });

    expect(payRulesFrom(checked).verified).toBe(true);
    expect(payRulesFrom(oneUnchecked).verified).toBe(false);
  });
});

describe('golden vectors of federal-labour 0.1.0', () => {
  const rules = payRulesFrom(lookup);

  it('pays two day-time overtime hours at a quarter over the basic hour', () => {
    // 07:00 to 17:00 on the first day; paid leave on every other day.
    const days: DayInput[] = datesOfMonth('2027-01').map((date, index) => ({
      date,
      kind: 'working',
      ...(index === 0
        ? { work: toWorkDay(date, [{ start: 420, end: 1020 }]) }
        : { leavePaidBp: 10_000 }),
    }));

    const line = computePayLine(
      {
        month: '2027-01',
        startDate: '2026-01-01',
        wage: { basicFils: BASIC_FILS, allowancesFils: {} },
        contractDailyMinutes: 480,
        shiftWorker: false,
        ramadan: [],
        days,
        deductions: [],
      },
      rules,
    );

    // 300,000 / 30 / 8 h = 1,250 an hour; two hours at 125% = 3,125.
    expect(line.parts.find((part) => part.code === 'overtime_day')?.fils).toBe(3125);
    expect(line.rulePacks).toEqual([PIN]);
  });

  it('gives six years of service 135 days of basic wage', () => {
    const result = gratuity(
      {
        startDate: '2021-01-01',
        endDate: '2026-12-30',
        unpaidDays: 0,
        lastBasicFils: BASIC_FILS,
      },
      rules,
    );

    // 2,190 days: 5 years at 21 days and 1 year at 30 days = 135 days at 10,000 a day.
    expect(result.amountFils).toBe(1_350_000);
    expect(result.rulePacks).toEqual([PIN]);
  });
});
