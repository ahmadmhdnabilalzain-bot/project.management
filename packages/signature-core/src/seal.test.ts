import { generateKeyPairSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  evidenceDigest,
  hashChannelFields,
  parseEnvelope,
  safeParseEnvelope,
  acrRank,
} from './envelope.js';
import { SignatureCoreError } from './errors.js';
import {
  checkSeal,
  ecPublicJwkSchema,
  sealEnvelope,
  sealMessage,
  SEAL_DOMAIN,
  type SealKeyPort,
} from './seal.js';
import { KEY_ID, makeFixture } from './test-support.js';

describe('sealMessage', () => {
  it('prefixes_the_domain_then_a_zero_byte_then_the_raw_digest', () => {
    const digest = new Uint8Array(32).fill(9);
    const message = sealMessage(digest);
    const prefix = new TextEncoder().encode(SEAL_DOMAIN);
    expect([...message.slice(0, prefix.length)]).toEqual([...prefix]);
    expect(message[prefix.length]).toBe(0);
    expect([...message.slice(prefix.length + 1)]).toEqual([...digest]);
  });
});

describe('sealEnvelope and checkSeal', () => {
  it('produces_a_raw_64_byte_seal_that_verifies', async () => {
    const { envelope, port, publicKey } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    expect(sealed.sealSignature).toHaveLength(64);
    expect(checkSeal(publicKey, evidenceDigest(envelope), sealed.sealSignature)).toEqual({
      ok: true,
    });
  });

  it('rejects_a_seal_over_another_envelope', async () => {
    const { envelope, port, publicKey } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    const other = { ...envelope, prevEvidenceSha256: 'c'.repeat(64) };
    expect(
      checkSeal(publicKey, evidenceDigest(parseEnvelope(other)), sealed.sealSignature),
    ).toEqual({
      ok: false,
      reason: 'SIGNATURE_MISMATCH',
    });
  });

  it('rejects_a_seal_made_without_the_domain_prefix', async () => {
    const { envelope, publicKey } = await makeFixture();
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { sign } = await import('node:crypto');
    const bare = new Uint8Array(
      sign('sha256', evidenceDigest(envelope), { key: privateKey, dsaEncoding: 'ieee-p1363' }),
    );
    expect(checkSeal(publicKey, evidenceDigest(envelope), bare).ok).toBe(false);
  });

  it('rejects_a_der_encoded_signature_as_malformed', async () => {
    const { envelope, publicKey } = await makeFixture();
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const { sign } = await import('node:crypto');
    const der = new Uint8Array(sign('sha256', sealMessage(evidenceDigest(envelope)), privateKey));
    expect(checkSeal(publicKey, evidenceDigest(envelope), der)).toEqual({
      ok: false,
      reason: 'SIGNATURE_MALFORMED',
    });
  });

  it('reports_a_malformed_or_off_curve_key_instead_of_throwing', async () => {
    const { envelope, port } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    const digest = evidenceDigest(envelope);
    expect(checkSeal({ kty: 'RSA' }, digest, sealed.sealSignature)).toEqual({
      ok: false,
      reason: 'KEY_MALFORMED',
    });
    const offCurve = ecPublicJwkSchema.parse({
      kty: 'EC',
      crv: 'P-256',
      x: 'A'.repeat(43),
      y: 'A'.repeat(43),
    });
    expect(checkSeal(offCurve, digest, sealed.sealSignature)).toEqual({
      ok: false,
      reason: 'KEY_MALFORMED',
    });
  });

  it('wraps_a_key_port_failure_with_the_cause', async () => {
    const { envelope } = await makeFixture();
    const failing: SealKeyPort = {
      sign: () => Promise.reject(new Error('kms down')),
      publicKey: () => Promise.reject(new Error('kms down')),
    };
    const error = await sealEnvelope(failing, envelope).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SignatureCoreError);
    expect((error as SignatureCoreError).code).toBe('SEAL_SIGNING_FAILED');
    expect(((error as SignatureCoreError).cause as Error).message).toBe('kms down');
  });

  it('refuses_a_der_length_signature_from_the_port', async () => {
    const { envelope } = await makeFixture();
    const der: SealKeyPort = {
      sign: () => Promise.resolve(new Uint8Array(71)),
      publicKey: () => Promise.reject(new Error('unused')),
    };
    await expect(sealEnvelope(der, envelope)).rejects.toThrow(/raw 64-byte/);
  });
});

describe('envelope', () => {
  it('rejects_an_unknown_seal_algorithm_and_extra_fields', async () => {
    const { envelope } = await makeFixture();
    expect(safeParseEnvelope({ ...envelope, seal: { alg: 'RS256', kid: KEY_ID } }).ok).toBe(false);
    expect(safeParseEnvelope({ ...envelope, extra: true }).ok).toBe(false);
    expect(() => parseEnvelope(null)).toThrow(SignatureCoreError);
  });

  it('ranks_acr_levels_weakest_first_and_unknown_below_all', () => {
    expect(acrRank('pm-password')).toBeLessThan(acrRank('pm-mfa'));
    expect(acrRank('pm-unknown')).toBe(-1);
  });

  it('hashes_only_the_declared_channel_fields', () => {
    const fields = {
      channel: 'mobile_bearer' as const,
      appVersion: '2.1.0',
      clientPlatformClass: 'phone',
      userAgentClass: { browserFamily: 'webview', osFamily: 'ios' },
      sidHash: 'd'.repeat(64),
    };
    expect(hashChannelFields(fields)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashChannelFields(fields)).not.toBe(
      hashChannelFields({ ...fields, appVersion: '2.1.1' }),
    );
    const refused = (): string => hashChannelFields({ ...fields, userAgent: 'raw' } as never);
    expect(refused).toThrow(SignatureCoreError);
    expect(refused).toThrow(/channel fields are invalid/);
  });
});
