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
  sealPublicJwkSchema,
  sealEnvelope,
  sealMessage,
  SEAL_DOMAIN,
  type SealKeyPort,
} from './seal.js';
import { KEY_ID, makeFixture } from './test-support.js';

function withSignBit(hex: string): string {
  const bytes = Buffer.from(hex, 'hex');
  bytes[31] = (bytes[31] ?? 0) | 0x80;
  return bytes.toString('hex');
}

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
    const { privateKey } = generateKeyPairSync('ed25519');
    const { sign } = await import('node:crypto');
    const bare = new Uint8Array(sign(null, evidenceDigest(envelope), privateKey));
    expect(checkSeal(publicKey, evidenceDigest(envelope), bare).ok).toBe(false);
  });

  it('rejects_a_signature_that_is_not_64_bytes_as_malformed', async () => {
    const { envelope, port, publicKey } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    const short = sealed.sealSignature.slice(0, 63);
    expect(checkSeal(publicKey, evidenceDigest(envelope), short)).toEqual({
      ok: false,
      reason: 'SIGNATURE_MALFORMED',
    });
  });

  it('accepts_only_an_ed25519_public_key', async () => {
    const { envelope, port } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    const digest = evidenceDigest(envelope);
    const p256 = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey;
    for (const key of [{ kty: 'RSA' }, p256.export({ format: 'jwk' }), { kty: 'OKP' }]) {
      expect(checkSeal(key, digest, sealed.sealSignature)).toEqual({
        ok: false,
        reason: 'KEY_MALFORMED',
      });
    }
  });

  // The points of small order, which verify signatures nobody made: with the identity as the key,
  // the signature `R = identity, S = 0` holds for every message.
  const SMALL_ORDER = [
    '0000000000000000000000000000000000000000000000000000000000000000',
    '0100000000000000000000000000000000000000000000000000000000000000',
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
    'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
    'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f',
  ];
  const jwkOf = (hex: string) => ({
    kty: 'OKP',
    crv: 'Ed25519',
    x: Buffer.from(hex, 'hex').toString('base64url'),
  });

  it.each(SMALL_ORDER.flatMap((hex) => [hex, withSignBit(hex)]))(
    'refuses_the_small_order_public_key_%s',
    (hex) => {
      expect(sealPublicJwkSchema.safeParse(jwkOf(hex)).success).toBe(false);
    },
  );

  // With the identity point as the key, the signature `R = identity, S = 0` holds for every
  // message on some runtimes. The verifier refuses the key itself, whatever the runtime does.
  it('refuses_the_seal_nobody_made', () => {
    const forged = Buffer.concat([Buffer.from(SMALL_ORDER[1] ?? '', 'hex'), Buffer.alloc(32)]);
    expect(checkSeal(jwkOf(SMALL_ORDER[1] ?? ''), new Uint8Array(32), forged)).toEqual({
      ok: false,
      reason: 'KEY_MALFORMED',
    });
  });

  it('reports_a_key_of_the_right_shape_that_did_not_sign_as_a_mismatch', async () => {
    const { envelope, port } = await makeFixture();
    const sealed = await sealEnvelope(port, envelope);
    const other = generateKeyPairSync('ed25519').publicKey.export({ format: 'jwk' });
    expect(checkSeal(other, evidenceDigest(envelope), sealed.sealSignature).ok).toBe(false);
  });

  it('wraps_a_key_port_failure_with_the_cause', async () => {
    const { envelope } = await makeFixture();
    const failing: SealKeyPort = {
      sign: () => Promise.reject(new Error('kms down')),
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
