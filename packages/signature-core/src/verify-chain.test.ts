import { hashEnvelope } from './envelope.js';
import { describe, expect, it } from 'vitest';

import { verifyBundle } from './bundle.js';
import { codes, makeFixture, type Fixture } from './test-support.js';
import { verifySignature } from './verify.js';
import type { ChainLink, VerificationResult, VerifyInput } from './verify-types.js';

describe('verifySignature: key status', () => {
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
      expect(result.findings.map((f) => f.code)).toEqual(['KEY_COMPROMISED', 'STEP_NOT_CHECKED']);
    });

    // The fixture is signed at 2026-12-07T14:03:11.482Z.
    const retired = async (retiredAt: unknown) => {
      const { input } = await makeFixture();
      if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
      const value = { ...input.key.value, status: 'retired', retiredAt };
      return verifySignature({ ...input, ...outside({ key: { status: 'ok', value } }) });
    };

    it.each(['2026-12-07T14:03:11.482Z', '2027-01-01T00:00:00.000Z'])(
      'a_retired_key_verifies_what_was_signed_up_to_its_retirement_%s',
      async (at) => {
        expect((await retired(at)).verdict).toBe('valid');
      },
    );

    it.each(['2026-12-07T14:03:11.481Z', null, undefined, 'soon'])(
      'KEY_RETIRED_for_the_retirement_time_%s',
      async (at) => {
        expect(codesOf(await retired(at))).toEqual(['KEY_RETIRED']);
      },
    );

    it('a_compromised_key_also_stops_at_its_retirement', async () => {
      const { input } = await makeFixture();
      const value = {
        ...storedKey(input),
        ...compromised('2027-01-01T00:00:00.000Z'),
        retiredAt: '2026-12-01T00:00:00.000Z',
      };
      expect(codes({ ...input, key: { status: 'ok', value } })).toContain('KEY_RETIRED');
    });
  });
});

/** s1 <- s2 <- s3 on one record, with the links s3 needs, newest first. */
async function threeSignatures(): Promise<{ last: Fixture; s2: ChainLink; s1: ChainLink }> {
  const first = await makeFixture();
  const second = await makeFixture(first.input.evidenceSha256);
  const third = await makeFixture(second.input.evidenceSha256);
  return {
    last: third,
    s2: { envelope: second.input.envelope },
    s1: { envelope: first.input.envelope },
  };
}

function tampered(link: ChainLink, patch: Record<string, unknown>): ChainLink {
  if (!('envelope' in link)) throw new Error('fixture');
  return { envelope: { ...(link.envelope as Record<string, unknown>), ...patch } };
}

const codesOf = (result: VerificationResult): string[] => result.findings.map((f) => f.code);

function storedKey(input: VerifyInput) {
  if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
  return input.key.value;
}

/** A value the types forbid: what a bad row or a careless adapter could hand in. */
const outside = (patch: Record<string, unknown>): Partial<VerifyInput> => patch;

const CHAIN_ATTACKS: [string, (s2: ChainLink, s1: ChainLink) => unknown[]][] = [
  ['truncation', (s2) => [s2]],
  ['truncation by claiming a null predecessor', (s2) => [{ ...s2, prevEvidenceSha256: null }]],
  [
    'truncation by rewriting the predecessor in the envelope',
    (s2) => [tampered(s2, { prevEvidenceSha256: null })],
  ],
  ['a removed middle link', (_s2, s1) => [s1]],
  ['swapped links', (s2, s1) => [s1, s2]],
  ['an altered link', (s2, s1) => [tampered(s2, { channelSha256: 'f'.repeat(64) }), s1]],
  ['an altered first link', (s2, s1) => [s2, tampered(s1, { channelSha256: 'f'.repeat(64) })]],
  ['a link with no envelope', (_s2, s1) => [{}, s1]],
  ['a link that is not an object', (_s2, s1) => [null, s1]],
  ['a repeated link', (s2, s1) => [s2, s1, s1]],
];

describe('the chain is rebuilt from the envelopes', () => {
  it('is_valid_live_with_the_complete_chain', async () => {
    const { last, s2, s1 } = await threeSignatures();
    const result = verifySignature({ ...last.input, chain: { status: 'ok', value: [s2, s1] } });
    expect(result).toMatchObject({ verdict: 'valid', findings: [] });
  });

  it('CHAIN_BROKEN_when_a_first_signature_is_given_a_predecessor', async () => {
    const first = await makeFixture();
    expect(
      codes({
        ...first.input,
        chain: { status: 'ok', value: [{ envelope: first.input.envelope }] },
      }),
    ).toEqual(['CHAIN_BROKEN']);
  });

  it.each(CHAIN_ATTACKS)('CHAIN_BROKEN_live_for_%s', async (_name, attack) => {
    const { last, s2, s1 } = await threeSignatures();
    const result = verifySignature({
      ...last.input,
      ...outside({ chain: { status: 'ok', value: attack(s2, s1) } }),
    });
    expect(codesOf(result)).toEqual(['CHAIN_BROKEN']);
  });

  const offline = (last: Fixture, chain: unknown[]): VerificationResult => {
    const key = storedKey(last.input);
    const bundle = {
      v: 1,
      statement: last.input.statement,
      statementSha256: last.input.statementSha256,
      envelope: last.input.envelope,
      evidenceSha256: last.input.evidenceSha256,
      sealSignature: Buffer.from(last.input.sealSignature).toString('base64url'),
      chain,
      publicKeys: [],
      anchor: { verdict: 'match', evidenceSha256: last.input.evidenceSha256 },
    };
    return verifyBundle(
      JSON.parse(JSON.stringify(bundle)),
      { keys: [key], requirement: last.input.requirement },
      last.input.verifiedAt,
    );
  };

  it('finds_nothing_wrong_offline_with_the_complete_chain_but_is_only_indeterminate', async () => {
    const { last, s2, s1 } = await threeSignatures();
    const result = offline(last, [s2, s1]);
    expect(result.verdict).toBe('indeterminate');
    expect(result.findings).toEqual([
      {
        code: 'STEP_NOT_CHECKED',
        severity: 'informational',
        detail: 'not checked: skipped: evidence, anchor, subject, attachments, rendition',
      },
    ]);
  });

  it.each(CHAIN_ATTACKS)('is_invalid_offline_for_%s', async (_name, attack) => {
    const { last, s2, s1 } = await threeSignatures();
    const result = offline(last, attack(s2, s1));
    expect(result.verdict).toBe('invalid');
    // Extra or missing fields on a link are refused by the bundle format itself.
    expect(['CHAIN_BROKEN', 'BUNDLE_INVALID']).toContain(result.findings[0]?.code);
  });

  const withheld = (link: unknown, position: number) => {
    const envelope = (link as { envelope: Parameters<typeof hashEnvelope>[0] }).envelope;
    return {
      withheld: {
        position,
        evidenceSha256: hashEnvelope(envelope),
        signedBy: 'Another company',
        signedAt: '2026-12-01T08:00:00.000Z',
        note: 'Held by the company that signed.',
      },
    };
  };

  it('proves a withheld link by its digest, and says what it cannot prove behind it', async () => {
    const { last, s2, s1 } = await threeSignatures();

    const result = offline(last, [withheld(s2, 2), s1]);

    expect(result.verdict).toBe('indeterminate');
    expect(result.findings.map((finding) => [finding.code, finding.severity])).toEqual([
      ['CHAIN_LINK_WITHHELD', 'informational'],
      ['STEP_NOT_CHECKED', 'informational'],
    ]);
  });

  it('refuses a withheld link whose digest is not the one the seal points to', async () => {
    const { last, s1 } = await threeSignatures();

    const result = offline(last, [withheld(s1, 2), s1]);

    expect(result.findings.map((finding) => finding.code)).toContain('CHAIN_BROKEN');
    expect(result.verdict).toBe('invalid');
  });

  it('refuses a chain cut short behind a withheld link, which its position gives away', async () => {
    const { last, s2 } = await threeSignatures();

    const result = offline(last, [withheld(s2, 2)]);

    expect(result.verdict).toBe('invalid');
    expect(result.findings.map((finding) => finding.code)).toContain('CHAIN_BROKEN');
  });

  it('still walks the whole links behind one that is withheld', async () => {
    const { last, s2, s1 } = await threeSignatures();

    const result = offline(last, [withheld(s2, 2), s1, s1]);

    expect(result.verdict).toBe('invalid');
  });
});
