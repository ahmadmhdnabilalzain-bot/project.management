import { describe, expect, it } from 'vitest';
import { validEntryV2 } from './fixtures.js';
import { validateAuthorityPack, type ValidatablePack } from './validate-pack.js';

type Rule = ValidatablePack['rules'][number];

const requirement = (slug: string, overrides: Parameters<typeof validEntryV2>[0] = {}): Rule => ({
  key: `authority.requirement.${slug}`,
  value: {
    type: 'parameters',
    value: validEntryV2({ title: { en: slug, ar: slug }, ...overrides }),
  },
});

const rule = (key: string, value: unknown): Rule => ({
  key,
  value: { type: 'parameters', value },
});

const pack = (rules: Rule[], emirate = 'dubai'): ValidatablePack => ({
  pack_id: 'candidate-test',
  title: 'CANDIDATE: test',
  jurisdiction: emirate === 'federal' ? { level: 'federal' } : { level: 'emirate', emirate },
  sources: [{ verified: false }],
  rules,
});

const codes = (subject: ValidatablePack, inherited?: ValidatablePack): string[] =>
  validateAuthorityPack(subject, inherited).map((issue) => issue.code);

const clock = {
  schema: 2,
  title: { en: 'Fatal accident notice', ar: 'إخطار حادث مميت' },
  arDraft: true,
  mark: 'official_source_named',
  basis: { references: ['FED-OSH-003'], instrument: 'Cabinet Resolution 33/2022', article: null },
  event: 'death',
  authorityArea: null,
  immediately: true,
  deadlines: [],
  to: ['Police'],
  openQuestions: [],
};

const recurring = {
  schema: 2,
  title: { en: 'Scaffold certificate', ar: 'شهادة السقالة' },
  arDraft: true,
  mark: 'unverified',
  basis: { references: ['DXB-DDA-010'], instrument: 'DDA Circular 656', article: null },
  authorityArea: 'dda',
  every: { amount: 7, unit: 'calendar_days' },
  openQuestions: [],
};

describe('authority pack checks for version 2', () => {
  it('accepts_a_valid_pack_with_a_clock_and_a_recurring_certificate', () => {
    const subject = pack([
      requirement('a'),
      rule('authority.clock.fatality', clock),
      rule('authority.recurring_certificate.scaffold', recurring),
    ]);
    expect(codes(subject)).toEqual([]);
  });

  it.each([
    ['a_clock_without_a_mark', 'authority.clock.x', { ...clock, mark: undefined }],
    ['a_clock_with_no_time_and_no_question', 'authority.clock.x', { ...clock, immediately: false }],
    [
      'a_recurring_certificate_with_no_interval_and_no_question',
      'authority.recurring_certificate.x',
      { ...recurring, every: null },
    ],
  ])('refuses_%s', (_what, key, value) => {
    expect(codes(pack([rule(key, value)]))).toContain('ENTRY_INVALID');
  });

  it('refuses_two_entries_that_say_the_same_thing', () => {
    const subject = pack([
      requirement('a', { title: { en: 'Same', ar: 'x' } }),
      requirement('b', { title: { en: 'same ', ar: 'y' } }),
    ]);
    expect(codes(subject)).toContain('DUPLICATE_ENTRY');
  });

  it('refuses_a_slug_that_would_hide_an_inherited_entry', () => {
    const federal = pack([requirement('a', { basis: basis('FED-OSH-003') })], 'federal');
    expect(codes(pack([requirement('a')]), federal)).toContain('SLUG_ALREADY_INHERITED');
  });

  it('lets_an_entry_depend_on_an_inherited_one', () => {
    const federal = pack([requirement('fed_cert', { basis: basis('FED-FIRE-003') })], 'federal');
    const local = pack([requirement('local', { dependsOn: ['fed_cert'] })]);
    expect(codes(local, federal)).toEqual([]);
    expect(codes(local)).toContain('DEPENDS_ON_UNKNOWN');
  });

  it.each([
    ['dubai', 'AUH-BLD-002'],
    ['federal', 'DXB-DM-001'],
  ])('refuses_a_reference_from_outside_%s', (where, id) => {
    const subject = pack([requirement('a', { basis: basis(id) })], where);
    expect(codes(subject)).toContain('REFERENCE_OUTSIDE_JURISDICTION');
  });

  it('accepts_a_federal_reference_in_an_emirate_pack', () => {
    expect(codes(pack([requirement('a', { basis: basis('FED-FIRE-003') })]))).toEqual([]);
  });
});

function basis(id: string): { references: string[]; instrument: string; article: null } {
  return { references: [id], instrument: 'Test', article: null };
}
