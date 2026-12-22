import { describe, expect, it } from 'vitest';
import { aesGcmOpen, aesGcmSeal } from './aes-gcm.js';

const hex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'hex'));
const toHex = (value: Uint8Array): string => Buffer.from(value).toString('hex');

/**
 * AES-256-GCM test cases 13, 14 and 16 of "The Galois/Counter Mode of Operation (GCM)",
 * McGrew and Viega, the vectors NIST SP 800-38D points to. Case 13 has no data, case 14 has
 * one zero block, case 16 has 60 bytes of data and 20 bytes of additional authenticated data.
 */
/** Test case 16's 256-bit key is this 128-bit value written twice (the spec's own definition). */
const TEST_16_HALF = 'feffe9928665731c6d6a8f9467308308';

const VECTORS = [
  {
    name: 'test case 13 (empty plaintext)',
    keyHex: '0000000000000000000000000000000000000000000000000000000000000000',
    nonce: '000000000000000000000000',
    aad: '',
    plaintext: '',
    ciphertext: '',
    tag: '530f8afbc74536b9a963b4f1c4cb738b',
  },
  {
    name: 'test case 14 (one zero block)',
    keyHex: '0000000000000000000000000000000000000000000000000000000000000000',
    nonce: '000000000000000000000000',
    aad: '',
    plaintext: '00000000000000000000000000000000',
    ciphertext: 'cea7403d4d606b6e074ec5d3baf39d18',
    tag: 'd0d1c8a799996bf0265b98b5d48ab919',
  },
  {
    name: 'test case 16 (60 bytes with additional data)',
    keyHex: `${TEST_16_HALF}${TEST_16_HALF}`,
    nonce: 'cafebabefacedbaddecaf888',
    aad: 'feedfacedeadbeeffeedfacedeadbeefabaddad2',
    plaintext:
      'd9313225f88406e5a55909c5aff5269a86a7a9531534f7da2e4c303d8a318a721c3c0c95956809532fcf0e2449a6b525b16aedf5aa0de657ba637b39',
    ciphertext:
      '522dc1f099567d07f47f37a32a84427d643a8cdcbfe5c0c97598a2bd2555d1aa8cb08e48590dbb3da7b08b1056828838c5f61e6393ba7a0abcc9f662',
    tag: '76fc6ece0f4e1768cddf8853bb2d551b',
  },
] as const;

describe('AES-256-GCM against published test vectors', () => {
  it.each(VECTORS)('$name: seals to the published ciphertext and tag', (vector) => {
    const sealed = aesGcmSeal(
      hex(vector.keyHex),
      hex(vector.nonce),
      hex(vector.plaintext),
      hex(vector.aad),
    );

    expect(toHex(sealed.ciphertext)).toBe(vector.ciphertext);
    expect(toHex(sealed.tag)).toBe(vector.tag);
  });

  it.each(VECTORS)('$name: opens the published ciphertext', (vector) => {
    const plaintext = aesGcmOpen(
      hex(vector.keyHex),
      hex(vector.nonce),
      { ciphertext: hex(vector.ciphertext), tag: hex(vector.tag) },
      hex(vector.aad),
    );

    expect(toHex(plaintext)).toBe(vector.plaintext);
  });

  it('rejects the published ciphertext under different associated data', () => {
    const vector = VECTORS[2];

    expect(() =>
      aesGcmOpen(
        hex(vector.keyHex),
        hex(vector.nonce),
        { ciphertext: hex(vector.ciphertext), tag: hex(vector.tag) },
        hex('00'),
      ),
    ).toThrow();
  });

  it('refuses a key or nonce of the wrong length', () => {
    expect(() =>
      aesGcmSeal(new Uint8Array(16), new Uint8Array(12), new Uint8Array(0), new Uint8Array(0)),
    ).toThrow(RangeError);
    expect(() =>
      aesGcmSeal(new Uint8Array(32), new Uint8Array(16), new Uint8Array(0), new Uint8Array(0)),
    ).toThrow(RangeError);
  });
});
