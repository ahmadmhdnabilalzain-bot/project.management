import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, computeContentHash, sealPack } from './content-hash.js';
import { PackValidationError } from './errors.js';
import { draftPack, numberRule } from '../test/fixtures/builders.js';

/** Frozen on purpose: if canonicalisation or hashing ever changes, every released pack would break. */
const GOLDEN_HASH = 'sha256:f107c7ccfdd6b7cde66f5d390b1776fc6d7d37a6edd55121cf89bd31fde104f3';

describe('canonicalJson', () => {
  it('sorts_keys_at_every_level_and_drops_undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: undefined }], c: 'x' } })).toBe(
      '{"a":{"c":"x","d":[3,{"z":1}]},"b":1}',
    );
  });

  it('is_independent_of_key_order', () => {
    expect(canonicalJson({ a: 1, b: 2 })).toBe(canonicalJson({ b: 2, a: 1 }));
  });
});

describe('computeContentHash', () => {
  it('matches_the_frozen_golden_vector_for_the_committed_example_pack', () => {
    const pack = JSON.parse(
      readFileSync(new URL('../test/fixtures/example-federal-2026.json', import.meta.url), 'utf8'),
    ) as {
      content_hash: string;
    };
    expect(pack.content_hash).toBe(GOLDEN_HASH);
    expect(computeContentHash(pack as never)).toBe(GOLDEN_HASH);
  });

  it('ignores_the_declared_hash_itself', () => {
    const sealed = sealPack(draftPack());
    expect(computeContentHash({ ...sealed, content_hash: `sha256:${'0'.repeat(64)}` })).toBe(
      sealed.content_hash,
    );
  });

  it('changes_when_any_value_changes', () => {
    const a = sealPack(draftPack());
    const b = sealPack(draftPack({ rules: [numberRule('example.overtime.multiplier', 1.26)] }));
    expect(a.content_hash).not.toBe(b.content_hash);
  });
});

describe('sealPack', () => {
  it('returns_a_manifest_with_a_valid_hash', () => {
    expect(sealPack(draftPack()).content_hash).toMatch(/^sha256:[0-9a-f]{64}$/u);
  });

  it('throws_a_typed_error_listing_the_problems_for_an_invalid_draft', () => {
    const attempt = () => sealPack({ ...draftPack(), version: 'x' });
    expect(attempt).toThrow(PackValidationError);
    expect(attempt).toThrow(/invalid/u);
    try {
      attempt();
    } catch (error) {
      expect((error as PackValidationError).code).toBe('RULE_PACK_INVALID');
      expect(JSON.stringify((error as PackValidationError).details)).toContain('version');
    }
  });
});
