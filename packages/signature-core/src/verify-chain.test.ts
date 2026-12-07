import { describe, expect, it } from 'vitest';

import { codes, makeFixture } from './test-support.js';
import { verifySignature } from './verify.js';

describe('verifySignature: key status and chain', () => {
  describe('key status', () => {
    const compromised = (compromisedAt: string | null) => ({
      status: 'compromised' as const,
      compromisedAt,
    });

    it('KEY_COMPROMISED_for_a_signature_at_or_after_the_compromise_time', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      for (const at of ['2026-12-07T14:03:11.482Z', '2026-12-01T00:00:00.000Z']) {
        expect(
          codes({
            ...input,
            key: { status: 'ok', value: { ...input.key.value, ...compromised(at) } },
          }),
        ).toEqual(['KEY_COMPROMISED']);
      }
    });

    it('stays_valid_with_a_note_when_sealed_before_compromise_and_anchored', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      const result = verifySignature({
        ...input,
        key: {
          status: 'ok',
          value: { ...input.key.value, ...compromised('2026-12-09T00:00:00.000Z') },
        },
      });
      expect(result).toMatchObject({ verdict: 'valid', notes: ['KEY_COMPROMISED_ANCHORED'] });
    });

    it('is_invalid_when_sealed_before_compromise_but_the_anchor_is_missing', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      const result = verifySignature({
        ...input,
        anchor: { status: 'ok', value: 'missing' },
        key: {
          status: 'ok',
          value: { ...input.key.value, ...compromised('2026-12-09T00:00:00.000Z') },
        },
      });
      expect(result.findings.map((f) => f.code)).toEqual(['ANCHOR_MISSING', 'KEY_COMPROMISED']);
    });

    it('is_invalid_when_a_compromised_key_has_no_valid_compromise_time', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      for (const at of [null, 'not-a-time']) {
        expect(
          codes({
            ...input,
            key: { status: 'ok', value: { ...input.key.value, ...compromised(at) } },
          }),
        ).toEqual(['KEY_COMPROMISED']);
      }
    });

    it('fails_closed_when_the_key_is_compromised_and_the_anchor_cannot_be_checked', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      const result = verifySignature({
        ...input,
        anchor: { status: 'skipped' },
        key: {
          status: 'ok',
          value: { ...input.key.value, ...compromised('2026-12-09T00:00:00.000Z') },
        },
      });
      expect(result.verdict).toBe('invalid');
      expect(result.findings.map((f) => f.code)).toEqual(['KEY_COMPROMISED']);
    });

    it('a_retired_key_still_verifies', async () => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      expect(
        verifySignature({
          ...input,
          key: { status: 'ok', value: { ...input.key.value, status: 'retired' } },
        }).verdict,
      ).toBe('valid');
    });
  });

  describe('chain', () => {
    it('accepts_a_complete_chain', async () => {
      const first = await makeFixture();
      const second = await makeFixture(first.input.evidenceSha256);
      const result = verifySignature({
        ...second.input,
        chain: {
          status: 'ok',
          value: [{ evidenceSha256: first.input.evidenceSha256, prevEvidenceSha256: null }],
        },
      });
      expect(result.verdict).toBe('valid');
    });

    it.each([
      [
        'a missing predecessor',
        (hash: string) => ({
          value: [] as { evidenceSha256: string; prevEvidenceSha256: string | null }[],
          hash,
        }),
      ],
      [
        'a wrong predecessor',
        (hash: string) => ({
          value: [{ evidenceSha256: 'e'.repeat(64), prevEvidenceSha256: null }],
          hash,
        }),
      ],
      [
        'a chain that never reaches the first signature',
        (hash: string) => ({
          value: [{ evidenceSha256: hash, prevEvidenceSha256: 'd'.repeat(64) }],
          hash,
        }),
      ],
    ])('CHAIN_BROKEN_for_%s', async (_name, make) => {
      const first = await makeFixture();
      const second = await makeFixture(first.input.evidenceSha256);
      const { value } = make(first.input.evidenceSha256);
      expect(codes({ ...second.input, chain: { status: 'ok', value } })).toEqual(['CHAIN_BROKEN']);
    });

    it('CHAIN_BROKEN_when_a_first_signature_claims_a_predecessor_that_is_not_listed', async () => {
      const { input } = await makeFixture();
      expect(
        codes({
          ...input,
          chain: {
            status: 'ok',
            value: [{ evidenceSha256: 'e'.repeat(64), prevEvidenceSha256: null }],
          },
        }),
      ).toEqual(['CHAIN_BROKEN']);
    });
  });
});
