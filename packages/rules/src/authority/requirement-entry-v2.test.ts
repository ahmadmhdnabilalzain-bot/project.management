import { describe, expect, it } from 'vitest';
import { evaluatePredicate } from './applicability.js';
import { validEntry, validEntryV2 } from './fixtures.js';
import { requirementEntrySchema, type Predicate } from './requirement-entry.js';

const accepts = (value: unknown): boolean => requirementEntrySchema.safeParse(value).success;

describe('requirement entry, schema version 2', () => {
  it('still_loads_a_version_1_entry', () => {
    expect(accepts(validEntry())).toBe(true);
  });

  it('accepts_a_complete_version_2_entry', () => {
    expect(accepts(validEntryV2())).toBe(true);
  });

  it.each([
    ['no Arabic title', { title: { en: 'A', ar: null } }],
    ['no mark', { mark: undefined }],
    ['an unknown mark', { mark: 'verified' }],
    ['no reference id', { basis: { references: [], instrument: 'Law', article: null } }],
    ['a bad reference id', { basis: { references: ['page 4'], instrument: 'L', article: null } }],
    ['an unknown silence rule', { silence: 'maybe' }],
    ['a deadline of zero', { deadlines: [deadline({ amount: 0 })] }],
    ['an unknown unit', { deadlines: [deadline({ unit: 'weeks' })] }],
    ['an unknown starting event', { deadlines: [deadline({ from: 'whenever' })] }],
    ['an unknown stage', { stage: 'ZZ' }],
    ['an unknown gate', { gate: 'opening' }],
  ])('refuses_%s', (_what, overrides) => {
    expect(accepts({ ...validEntryV2(), ...overrides })).toBe(false);
  });

  it.each<[string, Predicate]>([
    ['floor area', { attr: 'floorAreaM2', gte: 2000 }],
    ['peak hour trips', { attr: 'peakHourTrips', gte: 150 }],
    ['use of the building', { attr: 'buildingUse', in: ['hotel'] }],
    ['the authority below the emirate', { attr: 'authorityArea', eq: 'dda' }],
  ])('reads_%s_in_version_2_only', (_what, predicate) => {
    expect(accepts(validEntryV2({ appliesWhen: [predicate] }))).toBe(true);
    expect(accepts(validEntry({ appliesWhen: [predicate] }))).toBe(false);
  });

  it.each<[Predicate, number | string | null, string]>([
    [{ attr: 'floorAreaM2', gte: 2000 }, 2000, 'holds'],
    [{ attr: 'floorAreaM2', gte: 2000 }, 1999, 'fails'],
    [{ attr: 'peakHourTrips', gte: 150 }, null, 'unknown'],
    [{ attr: 'buildingUse', in: ['hotel'] }, 'office', 'fails'],
    [{ attr: 'authorityArea', eq: 'dda' }, 'dda', 'holds'],
  ])('evaluates_%o_for_%s', (predicate, value, expected) => {
    expect(evaluatePredicate(predicate, { [predicate.attr]: value })).toBe(expected);
  });
});

function deadline(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    amount: 30,
    unit: 'calendar_days',
    direction: 'after',
    from: 'application_submitted',
    by: 'authority',
    ...overrides,
  };
}
