import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bodyDigest,
  computeSignature,
  parseSignatureHeaders,
  signaturesMatch,
  signingString,
  withinWindow,
} from './ingest-signature.js';

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const DEVICE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const KEY_ID = `pmd1.${TENANT}.${DEVICE}`;
const NONCE = 'nonce-0123456789abcdef';
const SECRET = Buffer.alloc(32, 7);
const BODY = {
  events: [
    {
      seq: 1,
      workerRef: 'W-1',
      deviceTime: '2026-12-07T05:00:00Z',
      direction: 'in',
      verificationMethod: 'card',
    },
  ],
};

const good = (signature: string) => ({
  'x-device-key-id': KEY_ID,
  'x-device-timestamp': '1796619600',
  'x-device-nonce': NONCE,
  'x-device-signature': signature,
});
const SIG43 = 'A'.repeat(43);

describe('signing string', () => {
  it('is the prefix, key id, timestamp, nonce and body digest on five lines', () => {
    const signing = signingString({
      keyId: KEY_ID,
      timestamp: 1796619600,
      nonce: NONCE,
      body: BODY,
    });

    expect(signing.split('\n')).toEqual([
      'pm-attendance-ingest-v1',
      KEY_ID,
      '1796619600',
      NONCE,
      bodyDigest(BODY),
    ]);
  });

  it('does not depend on the key order or spacing of the body (RFC 8785)', () => {
    const reordered = {
      events: [
        {
          verificationMethod: 'card',
          direction: 'in',
          deviceTime: '2026-12-07T05:00:00Z',
          workerRef: 'W-1',
          seq: 1,
        },
      ],
    };

    expect(bodyDigest(reordered)).toBe(bodyDigest(BODY));
  });

  it('changes when any covered field changes', () => {
    const base = { keyId: KEY_ID, timestamp: 1796619600, nonce: NONCE, body: BODY };
    const changed = [
      { ...base, timestamp: 1796619601 },
      { ...base, nonce: 'nonce-0123456789abcdeX' },
      { ...base, keyId: `pmd1.${TENANT}.eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee` },
      { ...base, body: { events: [{ ...BODY.events[0], seq: 2 }] } },
      { ...base, body: { events: [{ ...BODY.events[0], workerRef: 'W-2' }] } },
      { ...base, body: { events: [{ ...BODY.events[0], deviceTime: '2026-12-07T05:00:01Z' }] } },
    ];
    const reference = signingString(base);

    for (const variant of changed) {
      expect(signingString(variant)).not.toBe(reference);
    }
  });
});

describe('golden vector (the protocol is frozen: devices implement exactly this)', () => {
  it('signs the documented example to a fixed value', () => {
    const signing = signingString({
      keyId: KEY_ID,
      timestamp: 1796619600,
      nonce: NONCE,
      body: BODY,
    });
    const expected = createHmac('sha256', SECRET).update(signing, 'utf8').digest();

    expect(computeSignature(SECRET, signing).equals(expected)).toBe(true);
    expect(computeSignature(SECRET, signing).toString('base64url')).toBe(
      'l175gxuNdCGNRy9SSct9C_ozIdRyRN1XMfr2zvHlzGg',
    );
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

describe('parseSignatureHeaders', () => {
  it('parses a well-formed set', () => {
    const parsed = parseSignatureHeaders(good(SIG43));

    expect(parsed).toMatchObject({ keyId: KEY_ID, timestamp: 1796619600, nonce: NONCE });
    expect(parsed?.signature).toHaveLength(32);
  });

  it.each([
    ['a missing header', { ...good(SIG43), 'x-device-nonce': undefined }],
    ['a repeated header', { ...good(SIG43), 'x-device-nonce': [NONCE, NONCE] }],
    ['a short nonce', { ...good(SIG43), 'x-device-nonce': 'short' }],
    ['a nonce with a space', { ...good(SIG43), 'x-device-nonce': 'nonce 0123456789abcdef' }],
    ['a non-numeric timestamp', { ...good(SIG43), 'x-device-timestamp': '12abc' }],
    ['a millisecond timestamp', { ...good(SIG43), 'x-device-timestamp': '1796619600000' }],
    ['a signature of the wrong length', good('A'.repeat(42))],
    ['a signature with padding', good(`${'A'.repeat(42)}=`)],
  ])('returns null for %s', (_label, headers) => {
    expect(parseSignatureHeaders(headers)).toBeNull();
  });
});

describe('withinWindow', () => {
  const now = Date.UTC(2026, 11, 7, 5, 0, 0);
  const nowSeconds = now / 1_000;

  it.each([
    [0, true],
    [300, true],
    [-300, true],
    [301, false],
    [-301, false],
  ])('offset %i seconds with a 300 second window is %s', (offset, expected) => {
    expect(withinWindow(nowSeconds + offset, now, 300)).toBe(expected);
  });
});
