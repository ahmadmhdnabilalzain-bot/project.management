import { describe, expect, it } from 'vitest';
import { validEntry } from './fixtures.js';
import {
  assertValidAuthorityPack,
  AuthorityPackError,
  type AuthorityPackIssueCode,
  validateAuthorityPack,
  type ValidatablePack,
} from './validate-pack.js';
import type { RequirementEntryV1 } from './requirement-entry.js';

type Rule = ValidatablePack['rules'][number];

const rule = (key: string, entry: RequirementEntryV1): Rule => ({
  key,
  value: { type: 'parameters', value: entry },
});
const requirement = (slug: string, overrides: Partial<RequirementEntryV1> = {}): Rule =>
  rule(`authority.requirement.${slug}`, validEntry(overrides));

function pack(rules: readonly Rule[], overrides: Partial<ValidatablePack> = {}): ValidatablePack {
  return {
    pack_id: 'demo-test',
    title: 'DEMO ONLY: test pack',
    sources: [{ verified: false }],
    rules,
    ...overrides,
  };
}

const codes = (value: ValidatablePack): AuthorityPackIssueCode[] =>
  validateAuthorityPack(value).map((issue) => issue.code);

describe('validateAuthorityPack', () => {
  it('accepts_a_valid_demo_pack', () => {
    expect(codes(pack([requirement('a'), requirement('b', { dependsOn: ['a'] })]))).toEqual([]);
  });

  it.each([
    ['a_key_outside_the_authority_namespace', 'labour.overtime.night', 'NOT_AUTHORITY_KEY'],
    ['an_unknown_family', 'authority.requirements.a', 'UNKNOWN_FAMILY'],
    ['a_slug_with_capitals', 'authority.requirement.Final', 'BAD_SLUG'],
    ['a_slug_on_the_soil_family', 'authority.soil_investigation.dubai', 'UNEXPECTED_SLUG'],
  ] as const)('rejects_%s', (_name, key, code) => {
    expect(codes(pack([rule(key, validEntry())]))).toEqual([code]);
  });

  it('rejects_a_value_that_is_not_parameters', () => {
    const bad: Rule = { key: 'authority.requirement.a', value: { type: 'number', value: 3 } };
    expect(codes(pack([bad]))).toEqual(['VALUE_NOT_PARAMETERS']);
  });

  it('rejects_a_requirement_entry_that_does_not_match_the_shape_and_names_the_field', () => {
    const bad = rule('authority.requirement.a', { ...validEntry(), stage: 'XX' as never });
    const found = validateAuthorityPack(pack([bad]));
    expect(found).toMatchObject([{ code: 'ENTRY_INVALID', key: 'authority.requirement.a' }]);
    expect(found[0]?.message).toContain('stage');
  });

  it('requires_a_schema_version_on_the_other_families', () => {
    const good: Rule = {
      key: 'authority.clock.noc_validity',
      value: { type: 'parameters', value: { schema: 1, days: 90 } },
    };
    const bad: Rule = {
      key: 'authority.clock.other',
      value: { type: 'parameters', value: { days: 90 } },
    };
    expect(codes(pack([good]))).toEqual([]);
    expect(codes(pack([bad]))).toEqual(['ENTRY_SCHEMA_VERSION_MISSING']);
  });

  it('rejects_a_dependency_on_a_requirement_that_is_not_in_the_pack', () => {
    expect(codes(pack([requirement('a', { dependsOn: ['ghost'] })]))).toEqual([
      'DEPENDS_ON_UNKNOWN',
    ]);
  });

  it('rejects_a_self_dependency_and_a_longer_cycle_once_each', () => {
    expect(codes(pack([requirement('a', { dependsOn: ['a'] })]))).toEqual(['DEPENDS_ON_CYCLE']);
    const cycle = pack([
      requirement('a', { dependsOn: ['c'] }),
      requirement('b', { dependsOn: ['a'] }),
      requirement('c', { dependsOn: ['b'] }),
    ]);
    expect(codes(cycle)).toEqual(['DEPENDS_ON_CYCLE']);
  });

  it('accepts_a_diamond_of_dependencies', () => {
    const diamond = pack([
      requirement('a'),
      requirement('b', { dependsOn: ['a'] }),
      requirement('c', { dependsOn: ['a'] }),
      requirement('d', { dependsOn: ['b', 'c'] }),
    ]);
    expect(codes(diamond)).toEqual([]);
  });

  describe('demo marking', () => {
    it('rejects_a_demo_pack_whose_title_does_not_say_demo', () => {
      expect(codes(pack([requirement('a')], { title: 'Dubai requirements' }))).toEqual([
        'DEMO_PACK_UNMARKED',
      ]);
    });
    it('rejects_a_demo_pack_with_a_verified_source', () => {
      expect(codes(pack([requirement('a')], { sources: [{ verified: true }] }))).toEqual([
        'DEMO_PACK_VERIFIED',
      ]);
    });
    it('rejects_a_real_looking_authority_key_in_a_demo_pack', () => {
      expect(codes(pack([requirement('a', { authorityKey: 'dxb.dm' })]))).toEqual([
        'DEMO_AUTHORITY_KEY_REQUIRED',
      ]);
    });
    it('rejects_a_demo_authority_key_in_a_real_pack', () => {
      const real = pack([requirement('a')], {
        pack_id: 'dxb-authority',
        title: 'Dubai',
        sources: [{ verified: true }],
      });
      expect(codes(real)).toEqual(['DEMO_AUTHORITY_IN_REAL_PACK']);
    });
    it('accepts_a_real_pack_with_real_authority_keys', () => {
      const real = pack([requirement('a', { authorityKey: 'dxb.dm' })], {
        pack_id: 'dxb-authority',
        title: 'Dubai',
        sources: [{ verified: true }],
      });
      expect(codes(real)).toEqual([]);
    });
  });
});

describe('assertValidAuthorityPack', () => {
  it('returns_for_a_valid_pack', () => {
    expect(() => {
      assertValidAuthorityPack(pack([requirement('a')]));
    }).not.toThrow();
  });

  it('throws_one_error_that_lists_every_issue_with_the_key', () => {
    const bad = pack(
      [requirement('a', { dependsOn: ['ghost'] }), rule('authority.requirement.Bad', validEntry())],
      { title: 'Plain' },
    );
    try {
      assertValidAuthorityPack(bad);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(AuthorityPackError);
      const failure = error as AuthorityPackError;
      expect(failure.code).toBe('AUTHORITY_PACK_INVALID');
      expect(failure.issues.map((issue) => issue.code).sort()).toEqual([
        'BAD_SLUG',
        'DEMO_PACK_UNMARKED',
        'DEPENDS_ON_UNKNOWN',
      ]);
      expect(failure.message).toContain('authority.requirement.Bad');
    }
  });
});
