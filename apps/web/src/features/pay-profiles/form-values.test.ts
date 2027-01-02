import { describe, expect, it } from 'vitest';
import { fromFils, initialValues, toFils, toTerms } from './form-values';

const person = {
  workerId: '0190c7a1-0000-7000-8000-0000000000a1',
  fullName: 'Amal',
  profile: null,
};

const filled = () => ({
  ...initialValues(person, '2027-01'),
  startDate: '2026-03-01',
  basic: '3000',
});

describe('amounts', () => {
  it.each([
    ['3000', 300_000],
    ['1234.5', 123_450],
    ['0.07', 7],
    ['0.29', 29],
  ])('reads %s as fils without rounding', (text, fils) => {
    expect(toFils(text)).toBe(fils);
    expect(toFils(fromFils(fils))).toBe(fils);
  });

  it.each(['', '-1', '1,000', '1.234', '12e3', '999999999999'])('refuses %j', (text) => {
    expect(toFils(text)).toBeNull();
  });
});

describe('the terms of the dialog', () => {
  it('are sent with the revision that was seen, and only the allowances that were typed', () => {
    const values = filled();

    const { terms } = toTerms(
      { ...values, allowances: { ...values.allowances, housing: '500.25' } },
      2,
    );

    expect(terms).toEqual({
      effectiveMonth: '2027-01',
      startDate: '2026-03-01',
      endDate: null,
      dailyMinutes: 480,
      restDay: 7,
      shiftWorker: false,
      unpaidBreakMinutes: 60,
      wage: { basicFils: 300_000, allowancesFils: { housing: 50_025 } },
      expectedRevision: 2,
    });
  });

  it('names every field that keeps them from being sent', () => {
    const values = {
      ...filled(),
      endDate: '2025-01-01',
      dailyHours: '13',
      breakMinutes: '200',
      basic: '0',
    };

    const { invalid } = toTerms(values, null);

    expect([...(invalid ?? [])].sort()).toEqual(['basic', 'breakMinutes', 'dailyHours', 'endDate']);
  });
});
