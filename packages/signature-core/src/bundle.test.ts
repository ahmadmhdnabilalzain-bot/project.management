import { describe, expect, it } from 'vitest';

import { buildBundle, verifyBundle, type BundleSource, type BundleTrust } from './bundle.js';
import { toBase64Url } from './hash.js';
import { makeFixture } from './test-support.js';
import type { StoredKey, VerificationResult } from './verify-types.js';

async function source(prev: string | null = null): Promise<BundleSource> {
  const { input } = await makeFixture(prev);
  if (input.key.status !== 'ok' || input.key.value === null) throw new Error('fixture');
  TRUSTED = { keys: [input.key.value], requirement: input.requirement };
  return {
    statement: input.statement,
    statementSha256: input.statementSha256,
    envelope: input.envelope,
    evidenceSha256: input.evidenceSha256,
    sealSignature: input.sealSignature,
    chain: [],
    publicKeys: [input.key.value],
    anchor: { verdict: 'match', evidenceSha256: input.evidenceSha256 },
  };
}

const REQUIREMENT = { levelMin: 'basic', acrMin: 'pm-password' } as const;
let TRUSTED: BundleTrust = { keys: [], requirement: REQUIREMENT };
function firstKey(built: BundleSource): StoredKey {
  const [key] = built.publicKeys;
  if (key === undefined) throw new Error('fixture has no key');
  return key;
}

const NOW = '2026-12-08T09:00:00.000Z';
const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

/** The findings that count against a bundle; `STEP_NOT_CHECKED` is on every offline result. */
const problems = (result: VerificationResult): string[] =>
  result.findings.filter((f) => f.severity === 'integrity').map((f) => f.code);

describe('verifyBundle', () => {
  it('is_indeterminate_offline_and_says_which_steps_were_not_checked', async () => {
    const result = verifyBundle(roundTrip(buildBundle(await source())), TRUSTED, NOW);
    expect(result.verdict).toBe('indeterminate');
    expect(problems(result)).toEqual([]);
    expect(result.notes).toEqual(['LIVE_STATUS_NOT_CHECKED']);
    expect(result.skippedSteps).toEqual([
      'evidence',
      'anchor',
      'subject',
      'attachments',
      'rendition',
    ]);
  });

  it('flags_a_changed_statement_inside_the_bundle', async () => {
    const bundle = roundTrip(buildBundle(await source())) as { statement: { signedAt: string } };
    bundle.statement.signedAt = '2026-12-07T14:03:11.483Z';
    expect(verifyBundle(bundle, TRUSTED, NOW).findings.map((f) => f.code)).toContain(
      'STATEMENT_HASH_MISMATCH',
    );
  });

  it('flags_a_flipped_seal_byte', async () => {
    const built = await source();
    const flipped = new Uint8Array(built.sealSignature);
    flipped[0] = (flipped[0] ?? 0) ^ 0xff;
    const tampered = buildBundle({ ...built, sealSignature: flipped });
    expect(problems(verifyBundle(roundTrip(tampered), TRUSTED, NOW))).toEqual(['SEAL_INVALID']);
  });

  it('rejects_a_bundle_forged_with_the_attackers_own_key_even_when_the_bundle_carries_that_key', async () => {
    const real = await source();
    const trustedReal = { keys: [firstKey(real)], requirement: REQUIREMENT };
    const forger = await source();
    const result = verifyBundle(roundTrip(buildBundle(forger)), trustedReal, NOW);
    expect(problems(result)).toEqual(['SEAL_INVALID']);
  });

  it('reports_KEY_UNKNOWN_when_the_trusted_set_lacks_the_key_even_if_the_bundle_carries_it', async () => {
    const built = await source();
    const result = verifyBundle(
      roundTrip(buildBundle(built)),
      { keys: [], requirement: REQUIREMENT },
      NOW,
    );
    expect(problems(result)).toEqual(['KEY_UNKNOWN']);
  });

  it('takes_key_status_from_the_trusted_set_and_fails_closed_without_an_anchor', async () => {
    const built = await source();
    const compromised = {
      ...firstKey(built),
      status: 'compromised' as const,
      compromisedAt: '2026-12-01T00:00:00.000Z',
    };
    const result = verifyBundle(
      roundTrip(buildBundle(built)),
      { keys: [compromised], requirement: REQUIREMENT },
      NOW,
    );
    expect(problems(result)).toEqual(['KEY_COMPROMISED']);
  });

  it('ignores_the_self_reported_anchor_and_reports_the_step_as_skipped', async () => {
    const built = await source();
    for (const verdict of ['match', 'missing', 'mismatch'] as const) {
      const result = verifyBundle(
        roundTrip(
          buildBundle({ ...built, anchor: { verdict, evidenceSha256: built.evidenceSha256 } }),
        ),
        TRUSTED,
        NOW,
      );
      expect(result.verdict).toBe('indeterminate');
      expect(problems(result)).toEqual([]);
      expect(result.skippedSteps).toContain('anchor');
    }
  });

  it('takes_the_requirement_from_the_caller_and_never_from_the_bundle', async () => {
    const built = await source();
    const bundle = roundTrip(buildBundle(built)) as Record<string, unknown>;
    const strict = {
      keys: TRUSTED.keys,
      requirement: { levelMin: 'basic', acrMin: 'pm-uaepass-sop3' },
    } as const;
    expect(problems(verifyBundle(bundle, strict, NOW))).toEqual(['LEVEL_BELOW_REQUIRED']);
    const lenient = verifyBundle(
      { ...bundle, requirement: { levelMin: 'basic', acrMin: 'pm-password' } },
      strict,
      NOW,
    );
    expect(problems(lenient)).toEqual(['BUNDLE_INVALID']);
  });

  it.each(['missing', 'mismatch'] as const)(
    'says_the_exporter_recorded_the_anchor_as_%s_and_that_it_is_unproven',
    async (verdict) => {
      const built = await source();
      const anchor = { verdict, evidenceSha256: built.evidenceSha256 };
      const result = verifyBundle(roundTrip(buildBundle({ ...built, anchor })), TRUSTED, NOW);
      expect(result.verdict).toBe('indeterminate');
      expect(result.findings).toContainEqual({
        code: 'BUNDLE_ANCHOR_UNPROVEN',
        severity: 'informational',
        detail: `the exporter recorded the audit anchor as ${verdict}; this cannot be proven offline`,
      });
    },
  );

  it('adds_no_anchor_finding_when_the_exporter_recorded_a_match', async () => {
    const result = verifyBundle(roundTrip(buildBundle(await source())), TRUSTED, NOW);
    expect(result.findings.map((f) => f.code)).toEqual(['STEP_NOT_CHECKED']);
  });

  it('does_not_need_the_bundles_own_public_keys', async () => {
    const built = await source();
    const result = verifyBundle(roundTrip(buildBundle({ ...built, publicKeys: [] })), TRUSTED, NOW);
    expect(result.verdict).toBe('indeterminate');
    expect(problems(result)).toEqual([]);
  });

  it('reports_a_broken_chain', async () => {
    const built = await source('c'.repeat(64));
    const result = verifyBundle(roundTrip(buildBundle(built)), TRUSTED, NOW);
    expect(problems(result)).toEqual(['CHAIN_BROKEN']);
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
      const result = verifyBundle(junk, TRUSTED, NOW);
      expect(result.verdict).toBe('invalid');
      expect(problems(result)).toEqual(['BUNDLE_INVALID']);
    }
  });

  it('reports_a_well_formed_but_short_seal_as_SEAL_INVALID', async () => {
    const good = roundTrip(buildBundle(await source())) as Record<string, unknown>;
    const result = verifyBundle({ ...good, sealSignature: 'AAAB' }, TRUSTED, NOW);
    expect(problems(result)).toEqual(['SEAL_INVALID']);
  });

  it('flags_a_malformed_envelope_without_a_key_id', async () => {
    const good = roundTrip(buildBundle(await source())) as Record<string, unknown>;
    const result = verifyBundle({ ...good, envelope: { seal: 5 } }, TRUSTED, NOW);
    expect(result.findings.map((f) => f.code)).toEqual(
      expect.arrayContaining(['EVIDENCE_INVALID', 'KEY_UNKNOWN']),
    );
  });

  it('encodes_the_seal_as_unpadded_base64url', async () => {
    const built = await source();
    expect(buildBundle(built).sealSignature).toBe(toBase64Url(built.sealSignature));
  });
});
