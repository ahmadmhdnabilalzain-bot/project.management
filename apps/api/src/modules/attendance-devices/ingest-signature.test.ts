import { createHash, createHmac } from 'node:crypto';
import { canonicalizeJson } from '@pm/contracts';
import { parseStrictJson } from './strict-json.js';
import { describe, expect, it } from 'vitest';
import {
  bodyDigest,
  computeSignature,
  parseSignatureHeaders,
  signaturesMatch,
  signingString,
  payloadHash,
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

describe('no time-based rejection', () => {
  it('parses any timestamp: an old or future one is not an authentication matter', () => {
    expect(parseSignatureHeaders({ ...good(SIG43), 'x-device-timestamp': '1' })).not.toBeNull();
    expect(
      parseSignatureHeaders({ ...good(SIG43), 'x-device-timestamp': '4102444800' }),
    ).not.toBeNull();
  });
});

describe('payloadHash', () => {
  it('is keyed by the device secret and sensitive to the content', () => {
    const one = payloadHash(SECRET, '{"seq":1}');

    expect(one).toHaveLength(32);
    expect(payloadHash(SECRET, '{"seq":1}').equals(one)).toBe(true);
    expect(payloadHash(SECRET, '{"seq":2}').equals(one)).toBe(false);
    expect(payloadHash(Buffer.alloc(32, 8), '{"seq":1}').equals(one)).toBe(false);
  });
});

describe('canonicalisation vector (the device SDK reuses this)', () => {
  // Written out by hand from RFC 8785: members sorted by name, no whitespace, shortest numbers.
  const input = '{ "z": [1, 2.50, 1e2], "a": "x\u00e9", "m": { "b": true, "a": null } }';
  const canonical = '{"a":"xé","m":{"a":null,"b":true},"z":[1,2.5,100]}';
  const sha256Hex = '5b3a7414b8784cffd4d5ea45e2b66292eb30fd721838318a8d7e2b26a8585963';

  it('canonicalises to the documented form and hashes to the documented digest', () => {
    expect(canonicalizeJson(JSON.parse(input))).toBe(canonical);
    expect(bodyDigest(JSON.parse(input))).toBe(
      createHash('sha256').update(canonical, 'utf8').digest('hex'),
    );
    expect(bodyDigest(JSON.parse(input))).toBe(sha256Hex);
  });
});

describe('published test vector (design 06 section 12.2; the device SDK runs the same one)', () => {
  const raw =
    '{ "sentAtDeviceTime": "2026-12-07T08:00:05Z", "events": [ { "workerRef": "w-\\u00e9", "direction": "in", "deviceTime": "2026-12-07T08:00:00Z", "deviceSeq": 9007199254740991, "verificationMethod": "card" } ], "batchId": "b-0001" }';
  const canonical =
    '{"batchId":"b-0001","events":[{"deviceSeq":9007199254740991,"deviceTime":"2026-12-07T08:00:00Z","direction":"in","verificationMethod":"card","workerRef":"w-é"}],"sentAtDeviceTime":"2026-12-07T08:00:05Z"}';
  const keyId =
    'pmd1.11111111-1111-4111-8111-111111111111.33333333-3333-4333-8333-333333333333.22222222-2222-4222-8222-222222222222';

  it('parses once, canonicalises, hashes and signs to the published values', () => {
    const body = parseStrictJson(Buffer.from(raw, 'utf8'));

    expect(canonicalizeJson(body)).toBe(canonical);
    expect(bodyDigest(body)).toBe(
      '6837e5ce9fea4ca82769a58e9d99fd45c1ad8683a4c77a97ccaf2b07efbf7608',
    );
    const signing = signingString({
      keyId,
      timestamp: 1796630400,
      nonce: 'AAAAAAAAAAAAAAAAAAAAAA',
      body,
    });
    const secret = Buffer.from(Array.from({ length: 32 }, (_unused, i) => i));
    expect(computeSignature(secret, signing).toString('base64url')).toBe(
      'b0Dnbsh9A5LzaSnPM1jeDij5NEyQ9cJXIT1dtLdjPbA',
    );
  });
});
