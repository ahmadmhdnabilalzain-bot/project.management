import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  ContentHashMismatchError,
  InvalidQueryError,
  PinnedPackNotFoundError,
  RuleError,
  UnverifiedPackError,
  ValueTypeMismatchError,
} from './errors.js';
import { emirate, federal } from './jurisdiction.js';
import { createRuleRegistry } from './registry.js';
import { BREAK, MULTIPLIER, allPacks, registryOf } from '../test/fixtures/registry-helpers.js';
import {
  federal2026,
  federal2027,
  seal,
  syntheticVerifiedSource,
} from '../test/fixtures/builders.js';

describe('production context', () => {
  it('refuses_a_rule_from_an_unverified_pack_in_production', () => {
    const registry = registryOf([federal2026()], 'production');
    const attempt = () => registry.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30' });
    expect(attempt).toThrow(UnverifiedPackError);
    try {
      attempt();
    } catch (error) {
      expect((error as UnverifiedPackError).code).toBe('RULE_PACK_UNVERIFIED');
      expect((error as UnverifiedPackError).details).toMatchObject({
        key: MULTIPLIER,
        pack_id: 'example-federal',
      });
    }
  });

  it('refuses_an_unverified_pack_when_it_is_pinned_too', () => {
    const open = registryOf([federal2026()]);
    const pack = open.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30' }).pack;
    const production = registryOf([federal2026()], 'production');
    expect(() =>
      production.resolve(MULTIPLIER, { jurisdiction: federal, at: '2026-06-30', pin: pack }),
    ).toThrow(UnverifiedPackError);
  });

  it('serves_a_fully_verified_pack_in_production', () => {
    const verified = seal({ sources: [syntheticVerifiedSource()] });
    const resolved = registryOf([verified], 'production').resolve(MULTIPLIER, {
      jurisdiction: federal,
      at: '2026-06-30',
    });
    expect(resolved.verified).toBe(true);
  });

  it('treats_a_pack_as_unverified_when_even_one_source_is_unverified', () => {
    const mixed = seal({
      sources: [
        syntheticVerifiedSource(),
        syntheticVerifiedSource({
          id: 'second',
          verified: false,
          verified_by: undefined,
          verified_on: undefined,
        }),
      ],
    });
    expect(() =>
      registryOf([mixed], 'production').resolve(MULTIPLIER, {
        jurisdiction: federal,
        at: '2026-06-30',
      }),
    ).toThrow(UnverifiedPackError);
  });

  it('serves_unverified_packs_outside_production_and_flags_them', () => {
    const resolved = registryOf([federal2026()]).resolve(MULTIPLIER, {
      jurisdiction: federal,
      at: '2026-06-30',
    });
    expect(resolved.verified).toBe(false);
  });
});

describe('typed access', () => {
  const registry = registryOf([federal2026()]);

  it('resolveAs_returns_a_narrowed_value_of_the_requested_type', () => {
    const resolved = registry.resolveAs(MULTIPLIER, 'number', {
      jurisdiction: federal,
      at: '2026-06-30',
    });
    expect(resolved.value.value).toBe(1.25);
    const percent = registry.resolveAs('example.vat.rate', 'percentage_bp', {
      jurisdiction: federal,
      at: '2026-06-30',
    });
    expect(percent.value.basis_points).toBe(999);
  });

  it('resolveAs_throws_a_typed_error_when_the_value_is_of_another_type', () => {
    const attempt = () =>
      registry.resolveAs(MULTIPLIER, 'money', { jurisdiction: federal, at: '2026-06-30' });
    expect(attempt).toThrow(ValueTypeMismatchError);
    expect(attempt).toThrow(/is a number, not a money/u);
  });
});

describe('queries', () => {
  const registry = registryOf(allPacks());

  it.each([
    ['a_malformed_date', { jurisdiction: federal, at: '2026-02-30' }],
    ['a_missing_date', { jurisdiction: federal }],
    [
      'a_malformed_jurisdiction',
      { jurisdiction: { level: 'emirate', emirate: 'atlantis' }, at: '2026-01-01' },
    ],
    ['a_malformed_pin', { jurisdiction: federal, at: '2026-01-01', pin: { pack_id: 'x' } }],
    ['an_unknown_member', { jurisdiction: federal, at: '2026-01-01', today: true }],
  ])('rejects_%s_with_a_typed_error', (_name, query) => {
    expect(() => registry.resolve(MULTIPLIER, query as never)).toThrow(InvalidQueryError);
  });
});

describe('list', () => {
  const registry = registryOf(allPacks());

  it('returns_every_rule_under_a_dotted_prefix_effective_on_the_date_in_key_order', () => {
    const keys = registry
      .list('example', { jurisdiction: federal, at: '2026-06-15' })
      .map((rule) => rule.key);
    expect(keys).toEqual([BREAK, MULTIPLIER, 'example.vat.rate']);
  });

  it('matches_whole_segments_only', () => {
    expect(
      registry.list('example.break', { jurisdiction: federal, at: '2026-06-15' }).map((r) => r.key),
    ).toEqual([BREAK]);
    expect(registry.list('example.bre', { jurisdiction: federal, at: '2026-06-15' })).toEqual([]);
    expect(
      registry.list(BREAK, { jurisdiction: federal, at: '2026-06-15' }).map((r) => r.key),
    ).toEqual([BREAK]);
  });

  it('omits_keys_with_nothing_in_force_that_day', () => {
    expect(
      registry.list('example', { jurisdiction: federal, at: '2027-06-15' }).map((r) => r.key),
    ).toEqual([MULTIPLIER]);
  });

  it('still_throws_for_an_unverified_pack_in_production_rather_than_hiding_it', () => {
    const production = registryOf(allPacks(), 'production');
    expect(() => production.list('example', { jurisdiction: federal, at: '2026-06-15' })).toThrow(
      UnverifiedPackError,
    );
  });

  it('rejects_a_malformed_query', () => {
    expect(() => registry.list('example', { jurisdiction: federal, at: 'soon' })).toThrow(
      InvalidQueryError,
    );
  });
});

describe('listVersions and listPacks', () => {
  const registry = registryOf(allPacks());

  it('lists_every_version_of_a_key_for_exactly_one_jurisdiction_oldest_first', () => {
    const versions = registry.listVersions(MULTIPLIER, federal);
    expect(versions.map((v) => [v.pack.version, v.effective_from, v.effective_to])).toEqual([
      ['1.0.0', '2026-01-01', '2027-01-01'],
      ['2.0.0', '2027-01-01', undefined],
    ]);
    expect(registry.listVersions(BREAK, emirate('dubai'))).toHaveLength(1);
    expect(registry.listVersions('example.unknown.key', federal)).toEqual([]);
  });

  it('lists_loaded_packs_as_metadata_only_with_the_verified_flag', () => {
    expect(registry.listPacks().map((p) => [p.pack_id, p.version, p.verified])).toEqual([
      ['example-federal', '1.0.0', false],
      ['example-federal', '2.0.0', false],
      ['example-dubai', '1.0.0', false],
      ['example-zone', '1.0.0', false],
    ]);
    expect(registry.listPacks()[0]).toEqual({
      pack_id: 'example-federal',
      version: '1.0.0',
      content_hash: federal2026().content_hash,
      jurisdiction: { level: 'federal' },
      effective_from: '2026-01-01',
      effective_to: '2027-01-01',
      verified: false,
    });
  });

  it('never_includes_rules_in_listPacks_even_in_production_for_an_unverified_pack', () => {
    const production = registryOf(allPacks(), 'production');
    const listed = production.listPacks();
    expect(listed).toHaveLength(4);
    for (const summary of listed) {
      expect(Object.keys(summary)).not.toContain('rules');
      expect(Object.keys(summary)).not.toContain('sources');
    }
    expect(JSON.stringify(listed)).not.toContain('example.overtime.multiplier');
  });
  it('sorts_versions_correctly_whatever_order_the_packs_were_loaded_in', () => {
    const reversed = registryOf([federal2027(), federal2026()]);
    expect(reversed.listVersions(MULTIPLIER, federal).map((v) => v.pack.version)).toEqual([
      '1.0.0',
      '2.0.0',
    ]);
  });
});

describe('loading', () => {
  it('fails_fast_when_a_pack_in_the_set_is_invalid', () => {
    expect(() => registryOf([federal2026(), { bogus: 1 }])).toThrow(/manifest schema/u);
  });

  it('keeps_resolved_values_immutable', () => {
    const resolved = registryOf([federal2026()]).resolve(MULTIPLIER, {
      jurisdiction: federal,
      at: '2026-06-30',
    });
    expect(Object.isFrozen(resolved.value)).toBe(true);
    expect(Object.isFrozen(resolved.source)).toBe(true);
  });
});

describe('getPack', () => {
  const ref = (pack: { pack_id: string; version: string; content_hash: string }) => ({
    pack_id: pack.pack_id,
    version: pack.version,
    content_hash: pack.content_hash,
  });

  it('returns_the_full_pack_outside_production', () => {
    const pack = registryOf(allPacks()).getPack(ref(federal2026()));
    expect(pack.rules.map((rule) => rule.key)).toContain(MULTIPLIER);
    expect(Object.isFrozen(pack)).toBe(true);
  });

  it('refuses_to_return_an_unverified_pack_in_production', () => {
    const attempt = () => registryOf(allPacks(), 'production').getPack(ref(federal2026()));
    expect(attempt).toThrow(UnverifiedPackError);
  });

  it('returns_a_verified_pack_in_production', () => {
    const verified = seal({ sources: [syntheticVerifiedSource()] });
    expect(registryOf([verified], 'production').getPack(ref(verified)).pack_id).toBe(
      'example-federal',
    );
  });

  it('refuses_a_reference_to_a_pack_that_is_not_loaded_or_has_another_hash', () => {
    const registry = registryOf(allPacks());
    expect(() => registry.getPack({ ...ref(federal2026()), version: '9.9.9' })).toThrow(
      PinnedPackNotFoundError,
    );
    expect(() =>
      registry.getPack({ ...ref(federal2026()), content_hash: `sha256:${'b'.repeat(64)}` }),
    ).toThrow(ContentHashMismatchError);
  });

  it('rejects_a_malformed_reference_with_a_typed_error', () => {
    expect(() => registryOf(allPacks()).getPack({ pack_id: 1 } as never)).toThrow(
      InvalidQueryError,
    );
  });
});

describe('every public failure is a typed RuleError', () => {
  const registry = registryOf(allPacks());
  const bad = { level: 'emirate', emirate: 'atlantis' } as never;

  it.each([
    ['listVersions_with_a_malformed_jurisdiction', () => registry.listVersions(MULTIPLIER, bad)],
    ['listVersions_with_a_malformed_key', () => registry.listVersions('Not A Key', federal)],
    [
      'resolve_with_a_malformed_key',
      () => registry.resolve('nope', { jurisdiction: federal, at: '2026-06-01' }),
    ],
    [
      'resolve_with_a_non_string_key',
      () => registry.resolve(undefined as never, { jurisdiction: federal, at: '2026-06-01' }),
    ],
    [
      'resolveAs_with_a_malformed_query',
      () => registry.resolveAs(MULTIPLIER, 'number', null as never),
    ],
    [
      'list_with_a_malformed_prefix',
      () => registry.list('Bad Prefix', { jurisdiction: federal, at: '2026-06-01' }),
    ],
    [
      'list_with_a_malformed_jurisdiction',
      () => registry.list('example', { jurisdiction: bad, at: '2026-06-01' }),
    ],
    ['a_bad_registry_context', () => createRuleRegistry({ packs: [], context: 'prod' as never })],
    [
      'a_pack_list_that_is_not_an_array',
      () => createRuleRegistry({ packs: {} as never, context: 'non_production' }),
    ],
    [
      'a_pack_that_cannot_be_cloned',
      () => createRuleRegistry({ packs: [() => 1], context: 'non_production' }),
    ],
  ])('%s', (_name, act) => {
    expect(act).toThrow(RuleError);
    try {
      act();
    } catch (error) {
      expect(error).toBeInstanceOf(RuleError);
      expect(error).not.toBeInstanceOf(ZodError);
    }
  });

  it('listVersions_names_the_invalid_query_code', () => {
    try {
      registry.listVersions(MULTIPLIER, bad);
      expect.unreachable();
    } catch (error) {
      expect((error as RuleError).code).toBe('RULE_INVALID_QUERY');
    }
  });
});
