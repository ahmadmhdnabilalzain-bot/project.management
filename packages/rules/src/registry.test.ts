import { describe, expect, it } from 'vitest';
import { ContentHashMismatchError, PinnedPackNotFoundError, RuleNotFoundError } from './errors.js';
import { emirate, federal, freeZone } from './jurisdiction.js';
import {
  BREAK,
  MULTIPLIER,
  allPacks,
  registryOf,
  valueOf,
} from '../test/fixtures/registry-helpers.js';
import {
  dubaiSummer,
  federal2026,
  federal2027,
  numberRule,
  seal,
} from '../test/fixtures/builders.js';

describe('date boundaries (half-open intervals)', () => {
  const registry = registryOf([federal2026(), federal2027()]);

  it('resolves_on_a_packs_first_day', () => {
    expect(valueOf(registry, MULTIPLIER, '2026-01-01')).toEqual({ type: 'number', value: 1.25 });
  });

  it('resolves_on_a_packs_last_effective_day', () => {
    expect(valueOf(registry, MULTIPLIER, '2026-12-31')).toEqual({ type: 'number', value: 1.25 });
  });

  it('switches_to_the_successor_on_the_day_the_predecessor_ends_with_no_gap', () => {
    expect(valueOf(registry, MULTIPLIER, '2027-01-01')).toEqual({ type: 'number', value: 1.5 });
  });

  it('never_resolves_before_the_first_pack_begins', () => {
    expect(() => valueOf(registry, MULTIPLIER, '2025-12-31')).toThrow(RuleNotFoundError);
  });

  it('keeps_resolving_forever_for_an_open_ended_pack', () => {
    expect(valueOf(registry, MULTIPLIER, '2099-12-31')).toEqual({ type: 'number', value: 1.5 });
  });

  it('reports_a_gap_as_not_found_and_never_falls_back_to_a_neighbouring_pack', () => {
    const gapped = registryOf([
      seal({ effective_to: '2026-04-01' }),
      seal({
        version: '2.0.0',
        effective_from: '2026-06-01',
        effective_to: undefined,
        rules: [numberRule(MULTIPLIER, 2)],
      }),
    ]);
    expect(valueOf(gapped, MULTIPLIER, '2026-03-31')).toEqual({ type: 'number', value: 1.25 });
    expect(() => valueOf(gapped, MULTIPLIER, '2026-04-01')).toThrow(RuleNotFoundError);
    expect(() => valueOf(gapped, MULTIPLIER, '2026-05-31')).toThrow(RuleNotFoundError);
    expect(valueOf(gapped, MULTIPLIER, '2026-06-01')).toEqual({ type: 'number', value: 2 });
  });

  it('honours_a_rule_entry_with_its_own_narrower_dates', () => {
    const registry = registryOf([
      seal({
        rules: [
          numberRule(MULTIPLIER, 1, { effective_from: '2026-03-01', effective_to: '2026-04-01' }),
        ],
      }),
    ]);
    expect(() => valueOf(registry, MULTIPLIER, '2026-02-28')).toThrow(RuleNotFoundError);
    expect(valueOf(registry, MULTIPLIER, '2026-03-01')).toEqual({ type: 'number', value: 1 });
    expect(() => valueOf(registry, MULTIPLIER, '2026-04-01')).toThrow(RuleNotFoundError);
  });
});

describe('not found', () => {
  it('names_the_key_date_and_jurisdictions_searched_and_has_no_default', () => {
    const registry = registryOf(allPacks());
    try {
      registry.resolve('example.missing.key', {
        jurisdiction: freeZone('dubai', 'example_zone'),
        at: '2026-07-15',
      });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(RuleNotFoundError);
      expect((error as RuleNotFoundError).code).toBe('RULE_NOT_FOUND');
      expect((error as RuleNotFoundError).details).toEqual({
        key: 'example.missing.key',
        at: '2026-07-15',
        jurisdiction: 'free_zone:dubai:example_zone',
        searched: ['free_zone:dubai:example_zone', 'emirate:dubai', 'federal'],
      });
    }
  });

  it('is_raised_by_an_empty_registry', () => {
    expect(() => valueOf(registryOf([]), MULTIPLIER, '2026-01-01')).toThrow(RuleNotFoundError);
  });
});

describe('precedence', () => {
  const registry = registryOf(allPacks());

  it('prefers_a_free_zone_rule_over_an_emirate_rule_over_a_federal_one', () => {
    const zone = freeZone('dubai', 'example_zone');
    expect(valueOf(registry, BREAK, '2026-07-15', zone)).toMatchObject({
      value: { start: '13:00' },
    });
    expect(valueOf(registry, BREAK, '2026-06-15', zone)).toMatchObject({
      value: { start: '12:30' },
    });
    expect(valueOf(registry, BREAK, '2026-05-15', zone)).toMatchObject({
      value: { start: '12:00' },
    });
  });

  it('falls_back_to_the_next_jurisdiction_only_when_the_more_specific_rule_is_not_in_force', () => {
    const zone = freeZone('dubai', 'example_zone');
    expect(valueOf(registry, BREAK, '2026-08-01', zone)).toMatchObject({
      value: { start: '12:30' },
    });
    expect(valueOf(registry, BREAK, '2026-09-16', zone)).toMatchObject({
      value: { start: '12:00' },
    });
  });

  it('reports_which_jurisdiction_and_pack_a_value_came_from', () => {
    const resolved = registry.resolve(BREAK, { jurisdiction: emirate('dubai'), at: '2026-06-15' });
    expect(resolved.jurisdiction).toEqual({ level: 'emirate', emirate: 'dubai' });
    expect(resolved.pack.pack_id).toBe('example-dubai');
    const inherited = registry.resolve(MULTIPLIER, {
      jurisdiction: emirate('dubai'),
      at: '2026-06-15',
    });
    expect(inherited.jurisdiction).toEqual({ level: 'federal' });
  });

  it('does_not_apply_a_rule_from_a_different_emirate_or_free_zone', () => {
    expect(valueOf(registry, BREAK, '2026-06-15', emirate('sharjah'))).toMatchObject({
      value: { start: '12:00' },
    });
    expect(valueOf(registry, BREAK, '2026-07-15', freeZone('dubai', 'other_zone'))).toMatchObject({
      value: { start: '12:30' },
    });
  });

  it('answers_a_federal_query_with_the_federal_rule_even_when_an_emirate_overrides_it', () => {
    expect(valueOf(registry, BREAK, '2026-06-15', federal)).toMatchObject({
      value: { start: '12:00' },
    });
  });

  it('applies_a_binding_federal_rule_to_every_jurisdiction', () => {
    const binding = seal({
      pack_id: 'example-binding',
      rules: [numberRule('example.break.floor', 2, { precedence: 'binding' })],
    });
    const registryWithBinding = registryOf([binding, dubaiSummer()]);
    expect(
      valueOf(
        registryWithBinding,
        'example.break.floor',
        '2026-06-15',
        freeZone('dubai', 'example_zone'),
      ),
    ).toEqual({
      type: 'number',
      value: 2,
    });
  });

  it('carries_the_statutory_or_contractual_kind_to_the_caller', () => {
    const registry = registryOf([
      seal({ rules: [numberRule('example.retention.pct', 5, { kind: 'contractual_default' })] }),
    ]);
    expect(
      registry.resolve('example.retention.pct', { jurisdiction: federal, at: '2026-02-01' }).kind,
    ).toBe('contractual_default');
  });
});

describe('pinning a released pack version', () => {
  const registry = registryOf(allPacks());

  it('reproduces_the_exact_value_a_record_was_computed_with_after_a_newer_pack_takes_over', () => {
    const resolved = registry.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30' });
    const pinned = registry.resolve(MULTIPLIER, {
      jurisdiction: federal,
      at: '2026-06-30',
      pin: resolved.pack,
    });
    expect(pinned).toEqual(resolved);
    expect(pinned.value).toEqual({ type: 'number', value: 1.25 });
  });

  it('resolves_only_inside_the_pinned_pack_never_a_newer_one', () => {
    const pin = federal2026();
    expect(() =>
      registry.resolve(MULTIPLIER, {
        jurisdiction: federal,
        at: '2027-06-30',
        pin: { pack_id: pin.pack_id, version: pin.version, content_hash: pin.content_hash },
      }),
    ).toThrow(RuleNotFoundError);
  });

  it('refuses_a_pin_to_a_version_that_is_not_loaded', () => {
    const pin = {
      pack_id: 'example-federal',
      version: '9.9.9',
      content_hash: federal2026().content_hash,
    };
    expect(() =>
      registry.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30', pin }),
    ).toThrow(PinnedPackNotFoundError);
  });

  it('refuses_a_pin_whose_hash_differs_from_the_loaded_pack', () => {
    const pin = {
      pack_id: 'example-federal',
      version: '1.0.0',
      content_hash: `sha256:${'a'.repeat(64)}`,
    };
    const attempt = () =>
      registry.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30', pin });
    expect(attempt).toThrow(ContentHashMismatchError);
  });

  it('refuses_a_pin_to_a_pack_of_a_jurisdiction_that_does_not_apply', () => {
    const dubai = dubaiSummer();
    const pin = {
      pack_id: dubai.pack_id,
      version: dubai.version,
      content_hash: dubai.content_hash,
    };
    expect(() =>
      registry.resolve(BREAK, { jurisdiction: emirate('sharjah'), at: '2026-06-15', pin }),
    ).toThrow(RuleNotFoundError);
    expect(
      registry.resolve(BREAK, { jurisdiction: emirate('dubai'), at: '2026-06-15', pin }).pack
        .pack_id,
    ).toBe('example-dubai');
  });

  it('refuses_a_pinned_rule_that_the_pack_does_not_define_on_that_date', () => {
    const dubai = dubaiSummer();
    const pin = {
      pack_id: dubai.pack_id,
      version: dubai.version,
      content_hash: dubai.content_hash,
    };
    expect(() =>
      registry.resolve(BREAK, { jurisdiction: emirate('dubai'), at: '2026-09-16', pin }),
    ).toThrow(RuleNotFoundError);
    expect(() =>
      registry.resolve(MULTIPLIER, { jurisdiction: emirate('dubai'), at: '2026-06-15', pin }),
    ).toThrow(RuleNotFoundError);
  });
});
