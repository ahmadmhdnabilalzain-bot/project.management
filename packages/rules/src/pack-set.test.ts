import { describe, expect, it } from 'vitest';
import {
  ContentHashMismatchError,
  DuplicatePackError,
  OverlappingPacksError,
  PackValidationError,
  PrecedenceConflictError,
} from './errors.js';
import { computeContentHash } from './content-hash.js';
import { loadPackSet } from './pack-set.js';
import {
  dubaiSummer,
  federal2026,
  federal2027,
  numberRule,
  seal,
} from '../test/fixtures/builders.js';

describe('loadPackSet', () => {
  it('loads_valid_packs_including_adjacent_successive_versions', () => {
    expect(loadPackSet([federal2026(), federal2027(), dubaiSummer()])).toHaveLength(3);
  });

  it('rejects_a_pack_that_does_not_match_the_schema_and_says_which_one', () => {
    const attempt = () => loadPackSet([federal2026(), { nonsense: true }]);
    expect(attempt).toThrow(PackValidationError);
    try {
      attempt();
    } catch (error) {
      expect((error as PackValidationError).details['position']).toBe(1);
    }
  });

  it('rejects_a_pack_edited_after_release_with_a_hash_mismatch', () => {
    const tampered = structuredClone(federal2026());
    tampered.rules[0] = numberRule('example.overtime.multiplier', 9.99);
    const attempt = () => loadPackSet([tampered]);
    expect(attempt).toThrow(ContentHashMismatchError);
    try {
      attempt();
    } catch (error) {
      const details = (error as ContentHashMismatchError).details;
      expect(details['declared']).toBe(tampered.content_hash);
      expect(details['actual']).not.toBe(tampered.content_hash);
    }
  });

  it('rejects_the_same_pack_id_and_version_loaded_twice', () => {
    expect(() => loadPackSet([federal2026(), federal2026()])).toThrow(DuplicatePackError);
  });

  it('rejects_two_packs_that_define_a_key_for_the_same_jurisdiction_on_overlapping_dates', () => {
    const overlapping = seal({
      version: '1.1.0',
      effective_from: '2026-12-31',
      effective_to: '2027-06-01',
    });
    const attempt = () => loadPackSet([federal2026(), overlapping]);
    expect(attempt).toThrow(OverlappingPacksError);
    expect(attempt).toThrow(/effective_to/u);
  });

  it('allows_the_same_key_in_different_jurisdictions_on_the_same_dates', () => {
    expect(() => loadPackSet([federal2026(), dubaiSummer()])).not.toThrow();
  });

  it('rejects_a_more_specific_override_of_a_binding_rule', () => {
    const binding = seal({
      pack_id: 'example-binding',
      rules: [numberRule('example.break.floor', 2, { precedence: 'binding' })],
    });
    const override = seal({
      pack_id: 'example-dubai-override',
      jurisdiction: { level: 'emirate', emirate: 'dubai' },
      rules: [numberRule('example.break.floor', 1)],
    });
    expect(() => loadPackSet([binding, override])).toThrow(PrecedenceConflictError);
  });

  it('allows_an_override_of_a_binding_rule_on_dates_where_the_binding_rule_is_not_in_force', () => {
    const binding = seal({
      pack_id: 'example-binding',
      effective_to: '2026-06-01',
      rules: [numberRule('example.break.floor', 2, { precedence: 'binding' })],
    });
    const override = seal({
      pack_id: 'example-dubai-override',
      jurisdiction: { level: 'emirate', emirate: 'dubai' },
      effective_from: '2026-06-01',
      rules: [numberRule('example.break.floor', 1)],
    });
    expect(() => loadPackSet([binding, override])).not.toThrow();
  });

  it('does_not_treat_a_different_emirate_as_overriding_a_binding_emirate_rule', () => {
    const binding = seal({
      pack_id: 'example-sharjah',
      jurisdiction: { level: 'emirate', emirate: 'sharjah' },
      rules: [numberRule('example.break.floor', 2, { precedence: 'binding' })],
    });
    const otherZone = seal({
      pack_id: 'example-dubai-zone',
      jurisdiction: { level: 'free_zone', code: 'example_zone', emirate: 'dubai' },
      rules: [numberRule('example.break.floor', 1)],
    });
    expect(() => loadPackSet([binding, otherZone])).not.toThrow();
  });

  it('returns_deep_frozen_private_copies_so_neither_side_can_mutate_a_released_pack', () => {
    const original = federal2026();
    const [loaded] = loadPackSet([original]);
    expect(loaded).toBeDefined();
    expect(Object.isFrozen(loaded)).toBe(true);
    expect(Object.isFrozen(loaded?.rules[0]?.value)).toBe(true);
    const mutate = () => {
      (loaded as { version: string }).version = '9.9.9';
    };
    expect(mutate).toThrow(TypeError);
    // The caller's own object is untouched and unfrozen, and mutating it later changes nothing.
    expect(Object.isFrozen(original)).toBe(false);
    original.version = '9.9.9';
    expect(loaded?.version).toBe('1.0.0');
  });

  it('rejects_a_released_pack_whose_text_is_not_nfc_even_if_its_hash_matches', () => {
    const draft = { ...federal2026(), title: 'cafe\u0301' };
    const { content_hash: _ignored, ...withoutHash } = draft;
    const hashed = { ...withoutHash, content_hash: computeContentHash(withoutHash) };
    expect(() => loadPackSet([hashed])).toThrow(PackValidationError);
  });
});
