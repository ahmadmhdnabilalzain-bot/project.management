import { describe, expect, it } from 'vitest';
import { RuleNotFoundError, UnverifiedPackError } from '../errors.js';
import { federal } from '../jurisdiction.js';
import { createRuleRegistry } from '../registry.js';
import { FEDERAL_LABOUR_PACK } from './federal-labour-pack.js';

const AT = { jurisdiction: federal, at: '2027-01-01' } as const;

describe('the federal labour pack', () => {
  it('has_the_content_that_was_released_under_this_version', () => {
    // A stored pay run points at this hash. Any change of content needs a new version.
    expect([FEDERAL_LABOUR_PACK.version, FEDERAL_LABOUR_PACK.content_hash]).toMatchInlineSnapshot(`
      [
        "0.1.0",
        "sha256:f623ec0bf7d723195ee51353d11ff51bd704dc158d5f7ea964b63252abaf212b",
      ]
    `);
  });

  it('is_refused_in_production_until_a_person_has_checked_it', () => {
    const registry = createRuleRegistry({ packs: [FEDERAL_LABOUR_PACK], context: 'production' });

    expect(() => registry.resolve('labour.hours.normal_daily', AT)).toThrow(UnverifiedPackError);
  });

  it('marks_every_figure_as_needing_a_professional_check', () => {
    expect(FEDERAL_LABOUR_PACK.sources.filter((source) => source.verified)).toEqual([]);
    expect(
      FEDERAL_LABOUR_PACK.rules.filter((rule) => !rule.note?.includes('professional check')),
    ).toEqual([]);
  });

  it('does_not_apply_before_the_law_did', () => {
    const registry = createRuleRegistry({
      packs: [FEDERAL_LABOUR_PACK],
      context: 'non_production',
    });

    expect(() =>
      registry.resolve('labour.hours.normal_daily', { ...AT, at: '2022-02-01' }),
    ).toThrow(RuleNotFoundError);
  });
});
