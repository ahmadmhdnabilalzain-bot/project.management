import { describe, expect, it } from 'vitest';
import { computeContentHash } from './content-hash.js';
import {
  isPackVerified,
  packDraftSchema,
  packManifestSchema,
  packRefOf,
  ruleInterval,
} from './manifest.js';
import {
  draftPack,
  numberRule,
  syntheticVerifiedSource,
  unverifiedSource,
} from '../test/fixtures/builders.js';

const issuesOf = (draft: unknown): string[] => {
  const result = packDraftSchema.safeParse(draft);
  return result.success
    ? []
    : result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
};

describe('pack manifest schema', () => {
  it('accepts_a_valid_draft_and_a_valid_sealed_pack', () => {
    const draft = draftPack();
    expect(issuesOf(draft)).toEqual([]);
    expect(
      packManifestSchema.safeParse({ ...draft, content_hash: computeContentHash(draft) }).success,
    ).toBe(true);
  });

  it.each([
    ['a_bad_semver', { version: '1.0' }, /version/u],
    ['an_uppercase_pack_id', { pack_id: 'Example' }, /pack_id/u],
    ['a_non_calendar_date', { effective_from: '2026-02-30' }, /effective_from/u],
    ['an_end_not_after_the_start', { effective_to: '2026-01-01' }, /effective_to/u],
    ['no_sources', { sources: [] }, /sources/u],
    ['no_rules', { rules: [] }, /rules/u],
  ])('rejects_%s', (_name, overrides, expected) => {
    expect(issuesOf(draftPack(overrides)).join('\n')).toMatch(expected);
  });

  it('rejects_an_unknown_field_so_it_cannot_hide_outside_the_reviewed_schema', () => {
    expect(issuesOf({ ...draftPack(), surprise: true }).join('\n')).toMatch(
      /surprise|Unrecognized/u,
    );
  });

  it('rejects_a_content_hash_that_is_not_sha256_hex', () => {
    expect(packManifestSchema.safeParse({ ...draftPack(), content_hash: 'md5:abc' }).success).toBe(
      false,
    );
  });

  it.each(['Overtime.multiplier', 'overtime', 'labour.Overtime', 'labour..x', '1.x'])(
    'rejects_the_rule_key_%s',
    (key) => {
      expect(issuesOf(draftPack({ rules: [numberRule(key, 1)] })).join('\n')).toMatch(/key/u);
    },
  );

  it('requires_a_verified_source_to_name_its_verifier_and_date', () => {
    const bad = draftPack({ sources: [unverifiedSource({ verified: true })] });
    expect(issuesOf(bad).join('\n')).toMatch(/verified source needs verified_by and verified_on/u);
    expect(issuesOf(draftPack({ sources: [syntheticVerifiedSource()] }))).toEqual([]);
  });

  it('rejects_a_rule_that_cites_an_unknown_source', () => {
    expect(
      issuesOf(draftPack({ rules: [numberRule('example.a.b', 1, { source: 'nope' })] })).join('\n'),
    ).toMatch(/unknown source "nope"/u);
  });

  it('rejects_duplicate_source_ids', () => {
    expect(
      issuesOf(draftPack({ sources: [unverifiedSource(), unverifiedSource()] })).join('\n'),
    ).toMatch(/duplicate source id/u);
  });

  it('rejects_a_rule_interval_outside_the_pack_interval', () => {
    const before = draftPack({
      rules: [numberRule('example.a.b', 1, { effective_from: '2025-12-31' })],
    });
    const after = draftPack({
      rules: [numberRule('example.a.b', 1, { effective_to: '2027-01-02' })],
    });
    const openEnded = draftPack({
      effective_to: '2027-01-01',
      rules: [numberRule('example.a.b', 1, { effective_from: '2026-02-01' })],
    });
    expect(issuesOf(before).join('\n')).toMatch(/outside the pack interval/u);
    expect(issuesOf(after).join('\n')).toMatch(/outside the pack interval/u);
    expect(issuesOf(openEnded)).toEqual([]);
  });

  it('rejects_a_rule_whose_end_is_not_after_its_start', () => {
    const rule = numberRule('example.a.b', 1, {
      effective_from: '2026-03-01',
      effective_to: '2026-03-01',
    });
    expect(issuesOf(draftPack({ rules: [rule] })).join('\n')).toMatch(
      /rule effective_to must be after/u,
    );
  });

  it('rejects_the_same_key_twice_for_overlapping_dates_inside_one_pack', () => {
    const rules = [numberRule('example.a.b', 1), numberRule('example.a.b', 2)];
    expect(issuesOf(draftPack({ rules })).join('\n')).toMatch(
      /defined twice for overlapping dates/u,
    );
  });

  it('allows_the_same_key_twice_when_the_dates_are_adjacent', () => {
    const rules = [
      numberRule('example.a.b', 1, { effective_to: '2026-07-01' }),
      numberRule('example.a.b', 2, { effective_from: '2026-07-01' }),
    ];
    expect(issuesOf(draftPack({ rules }))).toEqual([]);
  });

  it.each([
    [{ type: 'money', amount_minor: 1.5, currency: 'AED' }],
    [{ type: 'money', amount_minor: 100, currency: 'aed' }],
    [{ type: 'percentage_bp', basis_points: -1 }],
    [{ type: 'number', value: Number.NaN }],
    [{ type: 'parameters', value: { nested: new Date() } }],
    [{ type: 'unknown', value: 1 }],
  ])('rejects_the_rule_value_%j', (value) => {
    expect(
      issuesOf(draftPack({ rules: [{ ...numberRule('example.a.b', 1), value } as never] })).length,
    ).toBeGreaterThan(0);
  });
});

describe('helpers', () => {
  it('ruleInterval_defaults_to_the_pack_interval', () => {
    const pack = draftPack();
    expect(ruleInterval(pack, numberRule('example.a.b', 1))).toEqual({
      from: '2026-01-01',
      to: '2027-01-01',
    });
    expect(
      ruleInterval(pack, numberRule('example.a.b', 1, { effective_from: '2026-05-01' })),
    ).toEqual({
      from: '2026-05-01',
      to: '2027-01-01',
    });
  });

  it('a_pack_is_verified_only_when_every_source_is', () => {
    expect(isPackVerified({ sources: [syntheticVerifiedSource()] })).toBe(true);
    expect(
      isPackVerified({ sources: [syntheticVerifiedSource(), unverifiedSource({ id: 'b' })] }),
    ).toBe(false);
  });

  it('packRefOf_keeps_exactly_id_version_and_hash', () => {
    const ref = packRefOf({
      pack_id: 'p',
      version: '1.0.0',
      content_hash: `sha256:${'a'.repeat(64)}`,
    });
    expect(Object.keys(ref).sort()).toEqual(['content_hash', 'pack_id', 'version']);
  });
});
