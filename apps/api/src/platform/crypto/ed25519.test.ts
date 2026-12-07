import { describe, expect, it } from 'vitest';
import {
  ED25519_SIGNATURE_BYTES,
  ed25519PublicKeyFromSeed,
  ed25519Sign,
  ed25519Verify,
} from './ed25519.js';

const hex = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value.replaceAll(' ', ''), 'hex'));
const toHex = (value: Uint8Array): string => Buffer.from(value).toString('hex');

/** RFC 8032 section 7.1, "Test vectors for Ed25519". Copied from the RFC text. */
const RFC_8032_VECTORS = [
  {
    name: 'TEST 1 (empty message)',
    seed: '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60',
    publicKey: 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a',
    message: '',
    signature:
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
  },
  {
    name: 'TEST 2 (one byte)',
    seed: '4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb',
    publicKey: '3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c',
    message: '72',
    signature:
      '92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00',
  },
  {
    name: 'TEST 3 (two bytes)',
    seed: 'c5aa8df43f9f837bedb7442f31dcb7b166d38535076f094b85ce3a2e0b4458f7',
    publicKey: 'fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025',
    message: 'af82',
    signature:
      '6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a',
  },
] as const;

describe('Ed25519 against the RFC 8032 section 7.1 test vectors', () => {
  it.each(RFC_8032_VECTORS)('$name: derives the published public key', (vector) => {
    expect(toHex(ed25519PublicKeyFromSeed(hex(vector.seed)))).toBe(vector.publicKey);
  });

  it.each(RFC_8032_VECTORS)('$name: produces the published signature', (vector) => {
    expect(toHex(ed25519Sign(hex(vector.seed), hex(vector.message)))).toBe(vector.signature);
  });

  it.each(RFC_8032_VECTORS)('$name: verifies the published signature', (vector) => {
    expect(ed25519Verify(hex(vector.publicKey), hex(vector.message), hex(vector.signature))).toBe(
      true,
    );
  });
});

describe('Ed25519 verification', () => {
  const vector = RFC_8032_VECTORS[1];

  it('rejects a signature with any one bit flipped', () => {
    const signature = hex(vector.signature);
    for (let index = 0; index < ED25519_SIGNATURE_BYTES; index += 1) {
      const flipped = signature.slice();
      flipped[index] = (flipped[index] ?? 0) ^ 0x01;
      expect(
        ed25519Verify(hex(vector.publicKey), hex(vector.message), flipped),
        `byte ${String(index)}`,
      ).toBe(false);
    }
  });

  it('rejects a different message', () => {
    expect(ed25519Verify(hex(vector.publicKey), hex('73'), hex(vector.signature))).toBe(false);
  });

  it('rejects another key', () => {
    expect(
      ed25519Verify(hex(RFC_8032_VECTORS[0].publicKey), hex(vector.message), hex(vector.signature)),
    ).toBe(false);
  });

  it('answers false, not an exception, for wrong lengths', () => {
    expect(ed25519Verify(new Uint8Array(31), hex(vector.message), hex(vector.signature))).toBe(
      false,
    );
    expect(ed25519Verify(hex(vector.publicKey), hex(vector.message), new Uint8Array(63))).toBe(
      false,
    );
  });

  it('refuses a seed that is not 32 bytes', () => {
    expect(() => ed25519Sign(new Uint8Array(31), new Uint8Array(0))).toThrow(RangeError);
  });
});
