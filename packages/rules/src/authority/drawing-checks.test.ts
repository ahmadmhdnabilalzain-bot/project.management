import { describe, expect, it } from 'vitest';
import { EMIRATE_CODES } from '../jurisdiction.js';
import { DRAWING_CHECKS, loadDrawingChecks } from './drawing-checks.js';
import { REFERENCE_LINKS } from './packs/reference-links.js';

const valid = {
  id: 'dxb_stair_width',
  where: 'dubai',
  discipline: 'architecture',
  lookFor: 'Exit stair width',
  limit: 'at least 1.20 m',
  references: ['DXB-DBC-024'],
  instrument: 'Dubai Building Code 2021, B.6.4.1',
  mark: 'official_source_named',
} as const;

describe('drawing checks', () => {
  it('loads_the_checks_in_the_file', () => {
    expect(loadDrawingChecks(DRAWING_CHECKS)).toHaveLength(DRAWING_CHECKS.length);
  });

  it.each([
    ['no limit field', { limit: undefined }],
    ['an unknown discipline', { discipline: 'poetry' }],
    ['no reference', { references: [] }],
    ['a verified mark', { mark: 'verified' }],
    ['an emirate entry of another emirate', { references: ['AUH-VIL-001'] }],
  ])('refuses_a_check_with_%s', (_what, overrides) => {
    expect(() => loadDrawingChecks([{ ...valid, ...overrides }])).toThrow();
  });

  it('refuses_two_checks_with_one_id', () => {
    expect(() => loadDrawingChecks([valid, valid])).toThrow(/dxb_stair_width/u);
  });

  it('cites_entries_the_reference_holds_and_no_foreign_standard', () => {
    for (const check of loadDrawingChecks(DRAWING_CHECKS)) {
      for (const id of check.references) expect(REFERENCE_LINKS).toHaveProperty(id);
      expect(`${check.lookFor} ${String(check.limit)} ${check.instrument}`).not.toMatch(
        /\b(NFPA|ASCE|ACI|ASHRAE|ASTM|BS|EN|UBC|ICC|IBC)\b/u,
      );
    }
  });

  it('has_checks_for_the_federation_and_for_every_emirate_the_reference_gives_limits_for', () => {
    const where = new Set(DRAWING_CHECKS.map((check) => check.where));
    const without = ['umm_al_quwain', 'fujairah'];
    expect([...where].sort()).toEqual(
      ['federal', ...EMIRATE_CODES.filter((code) => !without.includes(code))].sort(),
    );
  });
});
