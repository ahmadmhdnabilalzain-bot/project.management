import { describe, expect, it } from 'vitest';
import { validEntry } from './fixtures.js';
import { predicateSchema, requirementEntrySchema } from './requirement-entry.js';

const issuesOf = (value: unknown): string[] => {
  const parsed = requirementEntrySchema.safeParse(value);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
};

describe('requirementEntrySchema', () => {
  it('accepts_a_valid_required_entry', () => {
    expect(issuesOf(validEntry())).toEqual([]);
  });

  it('accepts_a_conditional_entry_with_a_question', () => {
    expect(issuesOf(validEntry({ status: 'conditional', question: 'Is it needed?' }))).toEqual([]);
  });

  it('rejects_a_conditional_entry_without_a_question', () => {
    expect(issuesOf(validEntry({ status: 'conditional' }))).toContain(
      'a conditional entry needs the question put to the host',
    );
  });

  it('rejects_a_question_on_a_required_entry', () => {
    expect(issuesOf(validEntry({ question: 'Why?' }))).toContain(
      'only a conditional entry carries a question',
    );
  });

  it('rejects_a_gate_on_an_informational_entry', () => {
    expect(issuesOf(validEntry({ status: 'informational' }))).toContain(
      'an informational entry never gates, so its gate must be null',
    );
    expect(issuesOf(validEntry({ status: 'informational', gate: null }))).toEqual([]);
  });

  it('rejects_a_default_obtainer_outside_the_allowed_list', () => {
    const entry = validEntry({
      obtainedBy: { default: 'developer', allowed: ['lead_consultant'] },
    });
    expect(issuesOf(entry)).toContain(
      'the default obtainer must be one of the allowed party types',
    );
  });

  it('rejects_an_authority_as_obtainer', () => {
    const entry = { ...validEntry(), obtainedBy: { default: 'authority', allowed: ['authority'] } };
    expect(issuesOf(entry).length).toBeGreaterThan(0);
  });

  it('rejects_a_submit_guard_on_a_non_permit_entry', () => {
    expect(issuesOf(validEntry({ submitGuard: 'permit_application' }))).toContain(
      'submitGuard is for evidenceKind "permit" only',
    );
    expect(
      issuesOf(validEntry({ evidenceKind: 'permit', submitGuard: 'permit_application' })),
    ).toEqual([]);
  });

  it('rejects_a_submit_guard_that_is_not_a_permit_submission_gate', () => {
    expect(
      issuesOf({ ...validEntry({ evidenceKind: 'permit' }), submitGuard: 'site_start' }).length,
    ).toBeGreaterThan(0);
  });

  it.each([
    ['an_unknown_stage', { stage: 'XX' }],
    ['an_unknown_gate', { gate: 'opening' }],
    ['an_unknown_kind', { kind: 'licence' }],
    ['an_unknown_field', { surprise: true }],
    ['a_zero_validity', { validityMonths: 0 }],
    ['a_wrong_schema_version', { schema: 2 }],
    ['an_empty_english_title', { title: { en: '', ar: null } }],
    ['an_empty_allowed_list', { obtainedBy: { default: 'developer', allowed: [] } }],
    ['a_bad_authority_key', { authorityKey: 'Municipality' }],
  ])('rejects_%s', (_name, patch) => {
    expect(issuesOf({ ...validEntry(), ...patch }).length).toBeGreaterThan(0);
  });
});

describe('predicateSchema', () => {
  it.each([
    { attr: 'buildingClass', eq: 'villa' },
    { attr: 'buildingClass', in: ['villa', 'non_villa'] },
    { attr: 'storeysAboveGround', gte: 4 },
    { attr: 'heightMetres', lte: 23 },
    { attr: 'inMasterCommunity', eq: true },
  ])('accepts_%j', (predicate) => {
    expect(predicateSchema.safeParse(predicate).success).toBe(true);
  });

  it.each([
    { attr: 'colour', eq: 'red' },
    { attr: 'buildingClass' },
    { attr: 'storeysAboveGround', gte: 1, lte: 5 },
    { attr: 'buildingClass', in: [] },
    { attr: 'storeysAboveGround', gte: '4' },
  ])('rejects_%j', (predicate) => {
    expect(predicateSchema.safeParse(predicate).success).toBe(false);
  });
});

describe('predicate values match the type of the attribute', () => {
  const parse = (predicate: unknown) =>
    requirementEntrySchema.safeParse({ ...validEntry(), appliesWhen: [predicate] }).success;

  it.each([
    { attr: 'storeysAboveGround', eq: '4' },
    { attr: 'basementLevels', in: [1, '2'] },
    { attr: 'heightMetres', eq: true },
    { attr: 'inMasterCommunity', eq: 'true' },
    { attr: 'inMasterCommunity', gte: 1 },
    { attr: 'buildingClass', lte: 2 },
    { attr: 'buildingClass', eq: 'tower' },
    { attr: 'projectType', in: ['residential', 3] },
  ])('refuses %o', (predicate) => {
    expect(parse(predicate)).toBe(false);
  });

  it.each([
    { attr: 'storeysAboveGround', eq: 4 },
    { attr: 'heightMetres', lte: 23.5 },
    { attr: 'inMasterCommunity', eq: true },
    { attr: 'buildingClass', in: ['villa', 'non_villa'] },
    { attr: 'projectType', eq: 'mixed' },
  ])('accepts %o', (predicate) => {
    expect(parse(predicate)).toBe(true);
  });
});
