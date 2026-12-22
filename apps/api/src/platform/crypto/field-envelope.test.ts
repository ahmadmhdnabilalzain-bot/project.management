import { describe, expect, it } from 'vitest';
import { CRYPTO_ERROR_REASONS, CryptoError } from './crypto.errors.js';
import {
  ENVELOPE_VERSION,
  type FieldBinding,
  MAX_PLAINTEXT_BYTES,
  openField,
  parseEnvelope,
  sealField,
} from './field-envelope.js';

const KEY = new Uint8Array(32).fill(7);
const OTHER_KEY = new Uint8Array(32).fill(9);
const KEY_ID = '5b1e2c52-0a43-4a4e-9a55-9d2a4a1c0f01';
const BINDING: FieldBinding = {
  table: 'person_document',
  column: 'number_enc',
  rowId: '0b4f8a52-6d52-4c3f-8c58-7f4f8f5f3c10',
};
const OWNER = {
  tenantId: '11111111-1111-4111-8111-111111111111',
  subjectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
};
const PLAINTEXT = new TextEncoder().encode('784-1990-1234567-1');

const seal = (binding: FieldBinding = BINDING, key: Uint8Array = KEY): Uint8Array =>
  sealField({ owner: OWNER, keyId: KEY_ID, key, plaintext: PLAINTEXT, binding });

const open = (bytes: Uint8Array, binding: FieldBinding = BINDING, key: Uint8Array = KEY) =>
  openField({ envelope: parseEnvelope(bytes), key, owner: OWNER, binding });

function reasonOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (error instanceof CryptoError) {
      return error.reason;
    }
    throw error;
  }
  return 'no error';
}

describe('the field owner', () => {
  it.each([
    ['another person', { ...OWNER, subjectId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }],
    ['another tenant', { ...OWNER, tenantId: '22222222-2222-4222-8222-222222222222' }],
  ])('is bound: the value does not open for %s', (_name, owner) => {
    expect(
      reasonOf(() =>
        openField({ envelope: parseEnvelope(seal()), key: KEY, owner, binding: BINDING }),
      ),
    ).toBe(CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed);
  });
});

describe('field envelope', () => {
  it('round-trips a value', () => {
    expect(new TextDecoder().decode(open(seal()))).toBe('784-1990-1234567-1');
  });

  it('round-trips an empty value and the largest allowed value', () => {
    const empty = sealField({
      owner: OWNER,
      keyId: KEY_ID,
      key: KEY,
      plaintext: new Uint8Array(0),
      binding: BINDING,
    });
    const largest = sealField({
      owner: OWNER,
      keyId: KEY_ID,
      key: KEY,
      plaintext: new Uint8Array(MAX_PLAINTEXT_BYTES).fill(1),
      binding: BINDING,
    });

    expect(open(empty)).toHaveLength(0);
    expect(open(largest)).toHaveLength(MAX_PLAINTEXT_BYTES);
  });

  it('writes version 1, the key id and a 12-byte nonce in the documented layout', () => {
    const envelope = parseEnvelope(seal());

    expect(envelope.version).toBe(ENVELOPE_VERSION);
    expect(envelope.keyId).toBe(KEY_ID);
    expect(envelope.nonce).toHaveLength(12);
    expect(envelope.tag).toHaveLength(16);
    expect(envelope.ciphertext).toHaveLength(PLAINTEXT.length);
  });

  it('uses a fresh nonce for every value, so equal plaintexts give different envelopes', () => {
    const nonces = new Set(
      Array.from({ length: 50 }, () => Buffer.from(parseEnvelope(seal()).nonce).toString('hex')),
    );

    expect(nonces.size).toBe(50);
  });

  it('uses the injected random source for the nonce', () => {
    const envelope = parseEnvelope(
      sealField({
        owner: OWNER,
        keyId: KEY_ID,
        key: KEY,
        plaintext: PLAINTEXT,
        binding: BINDING,
        randomBytes: (size) => new Uint8Array(size).fill(3),
      }),
    );

    expect([...envelope.nonce]).toEqual(new Array<number>(12).fill(3));
  });

  it('does not contain the plaintext', () => {
    expect(Buffer.from(seal()).includes(Buffer.from(PLAINTEXT))).toBe(false);
  });

  describe('tamper: flipping one bit in each envelope field fails loudly', () => {
    const base = seal();
    const keyIdLength = KEY_ID.length;
    const nonceStart = 2 + keyIdLength;
    const ciphertextStart = nonceStart + 12;
    const tagStart = base.length - 16;
    const cases: readonly { field: string; offset: number; reason: string }[] = [
      { field: 'version', offset: 0, reason: CRYPTO_ERROR_REASONS.envelopeUnsupportedVersion },
      {
        field: 'key id (a character)',
        offset: 2,
        reason: CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      },
      {
        field: 'nonce',
        offset: nonceStart,
        reason: CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      },
      {
        field: 'ciphertext',
        offset: ciphertextStart,
        reason: CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      },
      { field: 'tag', offset: tagStart, reason: CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed },
    ];

    it.each(cases)('$field', ({ offset, reason }) => {
      const tampered = base.slice();
      tampered[offset] = (tampered[offset] ?? 0) ^ 0x01;

      expect(reasonOf(() => open(tampered))).toBe(reason);
    });

    it('every single byte flip fails, wherever it lands', () => {
      for (let offset = 0; offset < base.length; offset += 1) {
        const tampered = base.slice();
        tampered[offset] = (tampered[offset] ?? 0) ^ 0x80;
        expect(
          reasonOf(() => open(tampered)),
          `offset ${String(offset)}`,
        ).not.toBe('no error');
      }
    });

    it('a truncated or extended envelope fails', () => {
      expect(reasonOf(() => open(base.slice(0, base.length - 1)))).toBe(
        CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      );
      expect(reasonOf(() => open(new Uint8Array([...base, 0])))).toBe(
        CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      );
      expect(reasonOf(() => open(base.slice(0, 20)))).toBe(CRYPTO_ERROR_REASONS.envelopeMalformed);
      expect(reasonOf(() => parseEnvelope(new Uint8Array(0)))).toBe(
        CRYPTO_ERROR_REASONS.envelopeMalformed,
      );
    });
  });

  describe('associated data binds the value to its place', () => {
    it.each([
      ['another row', { ...BINDING, rowId: 'f0000000-6d52-4c3f-8c58-7f4f8f5f3c10' }],
      ['another column', { ...BINDING, column: 'other_enc' }],
      ['another table', { ...BINDING, table: 'company_document' }],
    ])('refuses a ciphertext moved to %s', (_name, moved) => {
      expect(reasonOf(() => open(seal(), moved))).toBe(
        CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      );
    });

    it('does not confuse parts that concatenate the same way', () => {
      const a = seal({ table: 'ab', column: 'c', rowId: 'r1' });

      expect(reasonOf(() => open(a, { table: 'a', column: 'bc', rowId: 'r1' }))).toBe(
        CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
      );
    });
  });

  it('refuses the wrong key', () => {
    expect(reasonOf(() => open(seal(), BINDING, OTHER_KEY))).toBe(
      CRYPTO_ERROR_REASONS.envelopeAuthenticationFailed,
    );
  });

  it('puts identifiers, never values, in the failure message', () => {
    try {
      open(seal(), { ...BINDING, column: 'other_enc' });
    } catch (error) {
      const text = (error as Error).message + JSON.stringify(error);
      expect(text).toContain('other_enc');
      expect(text).toContain(KEY_ID);
      expect(text).not.toContain('784-1990');
    }
  });

  it('refuses an unsupported version before it tries to decrypt', () => {
    const future = seal();
    future[0] = 2;

    expect(reasonOf(() => parseEnvelope(future))).toBe(
      CRYPTO_ERROR_REASONS.envelopeUnsupportedVersion,
    );
  });

  describe('input checks', () => {
    it('refuses a value over the size limit', () => {
      expect(
        reasonOf(() =>
          sealField({
            owner: OWNER,
            keyId: KEY_ID,
            key: KEY,
            plaintext: new Uint8Array(MAX_PLAINTEXT_BYTES + 1),
            binding: BINDING,
          }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.plaintextTooLarge);
    });

    it('refuses a key that is not 32 bytes and an empty or oversized key id', () => {
      expect(
        reasonOf(() =>
          sealField({
            owner: OWNER,
            keyId: KEY_ID,
            key: new Uint8Array(16),
            plaintext: PLAINTEXT,
            binding: BINDING,
          }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.invalidDataKey);
      expect(
        reasonOf(() =>
          sealField({ owner: OWNER, keyId: '', key: KEY, plaintext: PLAINTEXT, binding: BINDING }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.invalidDataKey);
      expect(
        reasonOf(() =>
          sealField({
            owner: OWNER,
            keyId: 'k'.repeat(256),
            key: KEY,
            plaintext: PLAINTEXT,
            binding: BINDING,
          }),
        ),
      ).toBe(CRYPTO_ERROR_REASONS.invalidDataKey);
    });

    it.each([
      { table: 'Person', column: 'number_enc', rowId: 'x' },
      { table: 'person_document', column: 'number enc', rowId: 'x' },
      { table: 'person_document', column: 'number_enc', rowId: '' },
      { table: 'person_document', column: 'number_enc', rowId: 'a/b' },
    ])('refuses the binding %j', (binding) => {
      expect(reasonOf(() => seal(binding))).toBe(CRYPTO_ERROR_REASONS.invalidBinding);
    });
  });
});
