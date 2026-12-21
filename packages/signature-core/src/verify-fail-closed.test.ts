import { describe, expect, it } from 'vitest';

import { canonicalize } from './canonical.js';
import { buildBundle, type BundleSource } from './bundle.js';
import { SignatureCoreError } from './errors.js';
import { makeFixture } from './test-support.js';
import { verifySignature } from './verify.js';
import type { StoredKey, VerificationResult, VerifyInput } from './verify-types.js';

const codesOf = (result: VerificationResult): string[] => result.findings.map((f) => f.code);

function storedKey(input: VerifyInput): StoredKey {
  if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
  return input.key.value;
}

/** A value the types forbid: what a bad row or a careless adapter could hand in. */
const outside = (patch: Record<string, unknown>): Partial<VerifyInput> => patch;

describe('verifySignature fails closed', () => {
  it('is_indeterminate_when_the_seal_lookup_is_skipped_even_with_an_all_zero_seal', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      sealSignature: new Uint8Array(64),
      key: { status: 'skipped' },
    });
    expect(result.verdict).toBe('indeterminate');
    expect(result.findings).toEqual([
      { code: 'STEP_NOT_CHECKED', severity: 'informational', detail: 'not checked: skipped: seal' },
    ]);
  });

  it.each([
    'columns',
    'key',
    'chain',
    'subjectSnapshot',
    'attachments',
    'anchor',
    'rendition',
  ] as const)('is_never_valid_when_the_%s_lookup_is_skipped_or_undefined', async (field) => {
    const { input } = await makeFixture();
    for (const lookup of [
      { status: 'skipped' },
      { status: 'ok', value: undefined },
      { status: 'surprise' },
      undefined,
    ]) {
      const result = verifySignature({ ...input, ...outside({ [field]: lookup }) });
      expect(result.verdict, JSON.stringify(lookup)).toBe('indeterminate');
    }
  });

  it.each(['Qualified', 'toString', '', undefined])(
    'LEVEL_BELOW_REQUIRED_for_the_unknown_levelMin_%s',
    async (levelMin) => {
      const { input } = await makeFixture();
      const result = verifySignature({
        ...input,
        ...outside({ requirement: { levelMin, acrMin: 'pm-password' } }),
      });
      expect(codesOf(result)).toEqual(['LEVEL_BELOW_REQUIRED']);
      expect(result.verdict).toBe('invalid');
    },
  );

  it('ANCHOR_MISMATCH_for_an_anchor_verdict_it_does_not_know', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      ...outside({ anchor: { status: 'ok', value: 'Match' } }),
    });
    expect(codesOf(result)).toEqual(['ANCHOR_MISMATCH']);
    expect(result.verdict).toBe('invalid');
  });

  it.each(['revoked', 'Active', undefined])(
    'KEY_STATUS_UNKNOWN_for_the_key_status_%s',
    async (status) => {
      const { input } = await makeFixture();
      const result = verifySignature({
        ...input,
        ...outside({ key: { status: 'ok', value: { ...storedKey(input), status } } }),
      });
      expect(codesOf(result)).toEqual(['KEY_STATUS_UNKNOWN']);
      expect(result.verdict).toBe('invalid');
    },
  );

  it.each(['2027', '2026-12-09', '2026-12-09T00:00:00Z', '2026-12-09T00:00:00.000+04:00'])(
    'KEY_COMPROMISED_when_compromisedAt_is_the_loose_instant_%s',
    async (compromisedAt) => {
      const { input } = await makeFixture();
      const result = verifySignature({
        ...input,
        key: {
          status: 'ok',
          value: { ...storedKey(input), status: 'compromised', compromisedAt },
        },
      });
      expect(codesOf(result)).toEqual(['KEY_COMPROMISED']);
    },
  );

  it('RENDITION_MISMATCH_when_neither_rendition_hash_is_present', async () => {
    const { input } = await makeFixture();
    const result = verifySignature({
      ...input,
      ...outside({ rendition: { status: 'ok', value: { anchor: 'match' } } }),
    });
    expect(codesOf(result)).toEqual(['RENDITION_MISMATCH']);
  });
});

describe('builder input errors', () => {
  it('canonicalize_throws_for_a_hole_in_a_sparse_array', () => {
    const sparse = new Array<number>(3);
    sparse[0] = 1;
    sparse[2] = 3;
    for (const value of [sparse, new Array<number>(1), { nested: sparse }]) {
      expect(() => canonicalize(value)).toThrow(SignatureCoreError);
    }
  });

  it('buildBundle_throws_SignatureCoreError_not_a_ZodError', async () => {
    const { input } = await makeFixture();
    const source: BundleSource = {
      statement: input.statement,
      statementSha256: 'not-a-hash',
      envelope: input.envelope,
      evidenceSha256: input.evidenceSha256,
      sealSignature: input.sealSignature,
      chain: [],
      publicKeys: [],
      anchor: { verdict: 'match', evidenceSha256: input.evidenceSha256 },
    };
    expect(() => buildBundle(source)).toThrow(SignatureCoreError);
    expect(() => buildBundle(source)).toThrow(/statementSha256/);
  });
});
