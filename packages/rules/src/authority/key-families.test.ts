import { describe, expect, it } from 'vitest';
import { AUTHORITY_KEY_FAMILIES, parseAuthorityKey, requirementKey } from './key-families.js';

describe('parseAuthorityKey', () => {
  it.each([
    ['authority.requirement.final_design_approval', 'requirement', 'final_design_approval'],
    ['authority.inspection_type.structural', 'inspection_type', 'structural'],
    ['authority.clock.noc_validity', 'clock', 'noc_validity'],
    ['authority.recurring_certificate.lifts', 'recurring_certificate', 'lifts'],
    ['authority.checklist.site_reviewing_file', 'checklist', 'site_reviewing_file'],
    ['authority.soil_investigation', 'soil_investigation', null],
  ])('accepts_%s', (key, family, slug) => {
    expect(parseAuthorityKey(key)).toEqual({ ok: true, family, slug });
  });

  it.each([
    ['labour.overtime.night_multiplier', 'NOT_AUTHORITY_KEY'],
    ['authority', 'UNKNOWN_FAMILY'],
    ['authority.requirements.x', 'UNKNOWN_FAMILY'],
    ['authority.requirement', 'BAD_SLUG'],
    ['authority.requirement.Final', 'BAD_SLUG'],
    ['authority.requirement.1st', 'BAD_SLUG'],
    ['authority.requirement.a.b', 'BAD_SLUG'],
    ['authority.soil_investigation.dubai', 'UNEXPECTED_SLUG'],
  ])('rejects_%s_as_%s', (key, problem) => {
    expect(parseAuthorityKey(key)).toEqual({ ok: false, problem });
  });

  it('lists_the_six_families_of_design_2_3', () => {
    expect([...AUTHORITY_KEY_FAMILIES].sort()).toEqual(
      [
        'checklist',
        'clock',
        'inspection_type',
        'recurring_certificate',
        'requirement',
        'soil_investigation',
      ].sort(),
    );
  });

  it('builds_a_requirement_key_that_parses_back', () => {
    expect(parseAuthorityKey(requirementKey('x_y'))).toEqual({
      ok: true,
      family: 'requirement',
      slug: 'x_y',
    });
  });
});
