import { describe, expect, it } from 'vitest';
import { deriveApplicability, evaluatePredicate } from './applicability.js';
import type { Predicate } from './requirement-entry.js';

const villa: Predicate = { attr: 'buildingClass', in: ['villa', 'non_villa'] };
const tall: Predicate = { attr: 'storeysAboveGround', gte: 4 };
const low: Predicate = { attr: 'heightMetres', lte: 23 };

describe('evaluatePredicate', () => {
  it('holds_when_the_value_is_in_the_list', () => {
    expect(evaluatePredicate(villa, { buildingClass: 'villa' })).toBe('holds');
  });
  it('fails_when_the_value_is_not_in_the_list', () => {
    expect(evaluatePredicate(villa, { buildingClass: 'warehouse' })).toBe('fails');
  });
  it('is_unknown_when_the_attribute_is_null_or_absent', () => {
    expect(evaluatePredicate(tall, { storeysAboveGround: null })).toBe('unknown');
    expect(evaluatePredicate(tall, {})).toBe('unknown');
  });
  it('compares_numbers_at_the_boundary', () => {
    expect(evaluatePredicate(tall, { storeysAboveGround: 4 })).toBe('holds');
    expect(evaluatePredicate(tall, { storeysAboveGround: 3 })).toBe('fails');
    expect(evaluatePredicate(low, { heightMetres: 23 })).toBe('holds');
    expect(evaluatePredicate(low, { heightMetres: 23.1 })).toBe('fails');
  });
  it('asks_instead_of_deciding_when_a_number_operator_meets_a_string', () => {
    expect(evaluatePredicate(tall, { storeysAboveGround: 'four' })).toBe('unknown');
  });
  it('treats_eq_false_as_a_real_answer', () => {
    expect(
      evaluatePredicate({ attr: 'inMasterCommunity', eq: true }, { inMasterCommunity: false }),
    ).toBe('fails');
  });
});

describe('deriveApplicability', () => {
  it('applies_to_a_required_entry_with_no_predicate', () => {
    expect(deriveApplicability({ status: 'required', appliesWhen: [] }, {})).toBe('applies');
  });
  it('applies_when_every_predicate_holds', () => {
    const entry = { status: 'conditional', appliesWhen: [villa, tall] } as const;
    expect(deriveApplicability(entry, { buildingClass: 'villa', storeysAboveGround: 5 })).toBe(
      'applies',
    );
  });
  it('is_not_applicable_when_a_predicate_fails', () => {
    const entry = { status: 'conditional', appliesWhen: [villa, tall] } as const;
    expect(deriveApplicability(entry, { buildingClass: 'villa', storeysAboveGround: 2 })).toBe(
      'not_applicable',
    );
  });
  it('is_not_applicable_when_one_predicate_fails_even_if_another_attribute_is_empty', () => {
    const entry = { status: 'required', appliesWhen: [villa, tall] } as const;
    expect(deriveApplicability(entry, { storeysAboveGround: 2 })).toBe('not_applicable');
  });
  it('is_unanswered_when_an_attribute_is_empty_and_nothing_fails', () => {
    const entry = { status: 'required', appliesWhen: [villa] } as const;
    expect(deriveApplicability(entry, {})).toBe('unanswered');
  });
  it('is_unanswered_for_a_conditional_entry_with_no_predicate', () => {
    expect(deriveApplicability({ status: 'conditional', appliesWhen: [] }, {})).toBe('unanswered');
  });
  it('applies_to_an_informational_entry_with_no_predicate', () => {
    expect(deriveApplicability({ status: 'informational', appliesWhen: [] }, {})).toBe('applies');
  });
});

describe('a rule finer than the facts', () => {
  const rule = (uses: string[]) => ({
    status: 'required' as const,
    appliesWhen: [{ attr: 'buildingUse' as const, in: uses }],
  });

  it.each([
    ['dwelling', 'mixed'],
    ['dwelling', 'other'],
    ['dwelling', 'labour_housing'],
    ['hotel', 'mixed'],
    ['health', 'other'],
    ['food', 'hotel'],
    ['food', 'retail'],
  ])('asks_about_a_%s_rule_on_a_%s_building_instead_of_dropping_it', (asked, actual) => {
    expect(deriveApplicability(rule([asked]), { buildingUse: actual })).toBe('unanswered');
  });

  it('still_drops_a_rule_that_the_use_rules_out', () => {
    expect(deriveApplicability(rule(['dwelling']), { buildingUse: 'office' })).toBe(
      'not_applicable',
    );
  });

  const asked = {
    schema: 2 as const,
    status: 'conditional' as const,
    question: 'Is a tower crane used?',
    appliesWhen: [{ attr: 'authorityArea' as const, eq: 'dda' }],
  };

  it('keeps_a_version_2_question_open_after_its_predicates_hold', () => {
    expect(deriveApplicability(asked, { authorityArea: 'dda' })).toBe('unanswered');
  });

  it('does_not_ask_the_question_where_a_predicate_fails', () => {
    expect(deriveApplicability(asked, { authorityArea: 'difc' })).toBe('not_applicable');
  });

  it('leaves_a_version_1_entry_as_the_design_has_it', () => {
    expect(deriveApplicability({ ...asked, schema: 1 }, { authorityArea: 'dda' })).toBe('applies');
  });
});
