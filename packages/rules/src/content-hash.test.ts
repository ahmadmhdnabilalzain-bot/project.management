import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { canonicalJson, computeContentHash, sealPack, sha256 } from './content-hash.js';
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

describe('sha256 port', () => {
  const hex = (text: string): string => sha256(new TextEncoder().encode(text));

  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
  ])('matches_the_published_sha256_vector_for_%j', (input, expected) => {
    expect(hex(input)).toBe(expected);
  });

  it('computeContentHash_hashes_the_utf8_bytes_of_the_canonical_json_through_the_given_port', () => {
    const seen: Uint8Array[] = [];
    const pack = draftPack();
    const hash = computeContentHash(pack, (bytes) => {
      seen.push(bytes);
      return 'f'.repeat(64);
    });
    expect(hash).toBe(`sha256:${'f'.repeat(64)}`);
    expect(seen).toHaveLength(1);
    expect(new TextDecoder().decode(seen[0])).toBe(canonicalJson(pack));
  });

  it('a_fixed_pack_always_gives_the_same_hash', () => {
    expect(sealPack(draftPack()).content_hash).toBe(sealPack(draftPack()).content_hash);
  });
});

describe('unicode normalisation', () => {
  const composed = 'caf\u00e9';
  const decomposed = 'cafe\u0301';

  it('rejects_a_pack_with_text_that_is_not_nfc', () => {
    const attempt = () => sealPack(draftPack({ title: decomposed }));
    expect(attempt).toThrow(PackValidationError);
    expect(
      JSON.stringify(
        (() => {
          try {
            attempt();
          } catch (e) {
            return (e as PackValidationError).details;
          }
          return null;
        })(),
      ),
    ).toContain('NFC');
  });

  it('accepts_the_same_text_in_nfc_form', () => {
    expect(sealPack(draftPack({ title: composed })).title).toBe(composed);
  });

  it('rejects_non_nfc_text_in_keys_and_nested_values', () => {
    const rules = [
      {
        ...numberRule('example.a.b', 0),
        value: { type: 'parameters' as const, value: { [decomposed]: [decomposed] } },
      },
    ];
    expect(() => sealPack(draftPack({ rules }))).toThrow(PackValidationError);
  });

  it('rejects_a_lone_surrogate', () => {
    expect(() => sealPack(draftPack({ title: 'bad\ud800' }))).toThrow(PackValidationError);
  });

  it('the_two_spellings_would_hash_differently_which_is_why_they_are_refused', () => {
    expect(canonicalJson(composed)).not.toBe(canonicalJson(decomposed));
  });
});
