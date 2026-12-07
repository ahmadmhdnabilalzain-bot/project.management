import { describe, expect, it } from 'vitest';

import { buildBundle, verifyBundle, type BundleSource } from './bundle.js';
import { toBase64Url } from './hash.js';
import { makeFixture } from './test-support.js';

async function source(prev: string | null = null): Promise<BundleSource> {
  const { input } = await makeFixture(prev);
  if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
  return {
    statement: input.statement,
    statementSha256: input.statementSha256,
    envelope: input.envelope,
    evidenceSha256: input.evidenceSha256,
    sealSignature: input.sealSignature,
    requirement: input.requirement,
    chain: [],
    publicKeys: [input.key.value],
    anchor: { verdict: 'match', evidenceSha256: input.evidenceSha256 },
  };
}

const NOW = '2026-12-08T09:00:00.000Z';
const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

describe('verifyBundle', () => {
  it('is_valid_offline_and_says_which_steps_were_not_checked', async () => {
    const result = verifyBundle(roundTrip(buildBundle(await source())), NOW);
    expect(result.verdict).toBe('valid');
    expect(result.notes).toEqual(['LIVE_STATUS_NOT_CHECKED']);
    expect(result.skippedSteps).toEqual(['evidence', 'subject', 'attachments', 'rendition']);
  });

  it('flags_a_changed_statement_inside_the_bundle', async () => {
    const bundle = roundTrip(buildBundle(await source())) as { statement: { signedAt: string } };
    bundle.statement.signedAt = '2026-12-07T14:03:11.483Z';
    expect(verifyBundle(bundle, NOW).findings.map((f) => f.code)).toContain(
      'STATEMENT_HASH_MISMATCH',
    );
  });

  it('flags_a_flipped_seal_byte', async () => {
    const built = await source();
    const flipped = new Uint8Array(built.sealSignature);
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    expect(
      verifyBundle(roundTrip(buildBundle({ ...built, sealSignature: flipped })), NOW).findings.map(
        (f) => f.code,
      ),
    ).toEqual(['SEAL_INVALID']);
  });

  it('treats_an_anchor_for_another_hash_as_a_mismatch', async () => {
    const built = await source();
    const result = verifyBundle(
      roundTrip(
        buildBundle({ ...built, anchor: { verdict: 'match', evidenceSha256: 'e'.repeat(64) } }),
      ),
      NOW,
    );
    expect(result.findings.map((f) => f.code)).toEqual(['ANCHOR_MISMATCH']);
  });

  it('reports_a_missing_key_and_a_broken_chain', async () => {
    const built = await source('c'.repeat(64));
    const result = verifyBundle(roundTrip(buildBundle({ ...built, publicKeys: [] })), NOW);
    expect(result.findings.map((f) => f.code)).toEqual(['KEY_UNKNOWN', 'CHAIN_BROKEN']);
  });

  it('is_BUNDLE_INVALID_for_any_malformed_input_and_never_throws', async () => {
    const good = roundTrip(buildBundle(await source())) as Record<string, unknown>;
    for (const junk of [
      null,
      1,
      'x',
      {},
      { ...good, v: 2 },
      { ...good, extra: 1 },
      { ...good, sealSignature: 'a=b' },
    ]) {
      const result = verifyBundle(junk, NOW);
      expect(result.verdict).toBe('invalid');
      expect(result.findings.map((f) => f.code)).toEqual(['BUNDLE_INVALID']);
    }
  });

  it('reports_a_well_formed_but_short_seal_as_SEAL_INVALID', async () => {
    const good = roundTrip(buildBundle(await source())) as Record<string, unknown>;
    expect(
      verifyBundle({ ...good, sealSignature: 'AAAB' }, NOW).findings.map((f) => f.code),
    ).toEqual(['SEAL_INVALID']);
  });

  it('flags_a_malformed_envelope_without_a_key_id', async () => {
    const good = roundTrip(buildBundle(await source())) as Record<string, unknown>;
    const result = verifyBundle({ ...good, envelope: { seal: 5 } }, NOW);
    expect(result.findings.map((f) => f.code)).toEqual(
      expect.arrayContaining(['EVIDENCE_INVALID', 'KEY_UNKNOWN']),
    );
  });

  it('encodes_the_seal_as_unpadded_base64url', async () => {
    const built = await source();
    expect(buildBundle(built).sealSignature).toBe(toBase64Url(built.sealSignature));
  });
});
