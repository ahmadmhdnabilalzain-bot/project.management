import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bodyDigest,
  computeSignature,
  digestsMatch,
  parseSignatureHeaders,
  payloadHash,
  signaturesMatch,
  signingString,
} from './ingest-signature.js';

const DEVICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BATCH = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const NONCE = 'nonce-0123456789abcdef';
const SECRET = Buffer.alloc(32, 7);
const BODY = Buffer.from('{"batchId":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","events":[]}', 'utf8');
const DIGEST = bodyDigest(BODY);
const SIG43 = 'A'.repeat(43);

const good = (signature: string) => ({
  'x-device-id': DEVICE,
  'x-device-created': '1796619600',
  'x-device-nonce': NONCE,
  'content-digest': `sha-256=:${DIGEST}:`,
  'x-device-signature': signature,
});

const parts = {
  deviceId: DEVICE,
  batchId: BATCH,
  created: 1796619600,
  nonce: NONCE,
  digest: DIGEST,
};

describe('body digest', () => {
  it('is the base64 SHA-256 of the exact bytes, so a changed byte changes it', () => {
    expect(DIGEST).toBe(createHash('sha256').update(BODY).digest('base64'));
    expect(DIGEST).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    const changed = Buffer.from(BODY);
    changed[10] = (changed[10] ?? 0) ^ 1;
    expect(bodyDigest(changed)).not.toBe(DIGEST);
  });

  it('is a constant-time comparison that refuses different lengths', () => {
    expect(digestsMatch(DIGEST, DIGEST)).toBe(true);
    expect(digestsMatch(DIGEST, `${DIGEST.slice(0, -2)}A=`)).toBe(false);
    expect(digestsMatch(DIGEST, DIGEST.slice(0, 10))).toBe(false);
  });
});

describe('signing string', () => {
  it('is the prefix, device id, batch id, created, nonce and digest on six lines', () => {
    expect(signingString(parts).split('\n')).toEqual([
      'pm-attendance-ingest-v2',
      DEVICE,
      BATCH,
      '1796619600',
      NONCE,
      DIGEST,
    ]);
  });

  it('changes when any covered field changes', () => {
    const reference = signingString(parts);
    const changed = [
      { ...parts, deviceId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' },
      { ...parts, batchId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' },
      { ...parts, created: 1796619601 },
      { ...parts, nonce: 'nonce-0123456789abcdeX' },
      { ...parts, digest: bodyDigest(Buffer.from('{}')) },
    ];

    for (const variant of changed) {
      expect(signingString(variant)).not.toBe(reference);
    }
  });
});

describe('golden vector (the protocol is frozen: devices implement exactly this)', () => {
  it('signs the documented example to a fixed value', () => {
    const signing = signingString(parts);
    const expected = createHmac('sha256', SECRET).update(signing, 'utf8').digest();

    expect(computeSignature(SECRET, signing).equals(expected)).toBe(true);
    expect(computeSignature(SECRET, signing).toString('base64url')).toBe(GOLDEN);
  });
});

describe('signaturesMatch', () => {
  it('accepts equal MACs and refuses any difference or length mismatch', () => {
    const mac = computeSignature(SECRET, 'x');
    const other = Buffer.from(mac);
    other[31] = (other[31] ?? 0) ^ 1;

    expect(signaturesMatch(mac, Buffer.from(mac))).toBe(true);
    expect(signaturesMatch(mac, other)).toBe(false);
    expect(signaturesMatch(mac, mac.subarray(0, 31))).toBe(false);
    expect(signaturesMatch(mac.subarray(0, 31), mac.subarray(0, 31))).toBe(false);
  });
});

describe('payloadHash', () => {
  it('is keyed by the device secret and sensitive to the content', () => {
    const one = payloadHash(SECRET, '{"deviceSeq":1}');

    expect(one).toHaveLength(32);
    expect(payloadHash(SECRET, '{"deviceSeq":1}').equals(one)).toBe(true);
    expect(payloadHash(SECRET, '{"deviceSeq":2}').equals(one)).toBe(false);
    expect(payloadHash(Buffer.alloc(32, 8), '{"deviceSeq":1}').equals(one)).toBe(false);
  });
});

describe('parseSignatureHeaders', () => {
  it('parses a well-formed set and lower-cases the device id', () => {
    const parsed = parseSignatureHeaders({
      ...good(SIG43),
      'x-device-id': DEVICE.toUpperCase(),
    });

    expect(parsed).toMatchObject({
      deviceId: DEVICE,
      created: 1796619600,
      nonce: NONCE,
      digest: DIGEST,
    });
    expect(parsed?.signature).toHaveLength(32);
  });

  it.each([
    ['a missing header', { ...good(SIG43), 'x-device-nonce': undefined }],
    ['a missing digest', { ...good(SIG43), 'content-digest': undefined }],
    ['a repeated header', { ...good(SIG43), 'x-device-nonce': [NONCE, NONCE] }],
    ['a short nonce', { ...good(SIG43), 'x-device-nonce': 'short' }],
    ['a nonce with a space', { ...good(SIG43), 'x-device-nonce': 'nonce 0123456789abcdef' }],
    ['a non-numeric created', { ...good(SIG43), 'x-device-created': '12abc' }],
    ['a device id that is not a UUID', { ...good(SIG43), 'x-device-id': 'device-1' }],
    [
      'a digest with another algorithm',
      { ...good(SIG43), 'content-digest': `sha-512=:${DIGEST}:` },
    ],
    [
      'a digest that is not base64 of 32 bytes',
      { ...good(SIG43), 'content-digest': 'sha-256=:AAAA:' },
    ],
    ['a signature of the wrong length', good('A'.repeat(42))],
    ['a signature with padding', good(`${'A'.repeat(42)}=`)],
  ])('returns null for %s', (_label, headers) => {
    expect(parseSignatureHeaders(headers)).toBeNull();
  });

  it('has no notion of time: an old or future `created` still parses (no time-based rejection)', () => {
    expect(parseSignatureHeaders({ ...good(SIG43), 'x-device-created': '1' })).not.toBeNull();
    expect(
      parseSignatureHeaders({ ...good(SIG43), 'x-device-created': '999999999999' }),
    ).not.toBeNull();
  });
});

const GOLDEN = 'bWvPCLmVFCT23-ZUSBqz1OQu3M-BDxYN2FeCvQq88OY';
