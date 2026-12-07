import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  AesGcmSecretSealer,
  SecretSealingError,
  UnconfiguredSecretSealer,
} from './secret-sealer.js';

const key = (): Buffer => randomBytes(32);
const sealerWith = (id = 'v1') => new AesGcmSecretSealer(new Map([[id, key()]]), id);
const SECRET = Buffer.from('0123456789abcdef0123456789abcdef');

describe('AesGcmSecretSealer', () => {
  it('opens what it sealed, and the stored bytes are not the secret', () => {
    const sealer = sealerWith();

    const sealed = sealer.seal(SECRET, 'tenant|device');

    expect(sealed.bytes).toHaveLength(12 + 16 + SECRET.length);
    expect(sealed.bytes.includes(SECRET)).toBe(false);
    expect(sealer.open(sealed, 'tenant|device').equals(SECRET)).toBe(true);
  });

  it('seals the same secret to different bytes every time (random IV)', () => {
    const sealer = sealerWith();

    expect(sealer.seal(SECRET, 'a').bytes.equals(sealer.seal(SECRET, 'a').bytes)).toBe(false);
  });

  it('refuses a value moved to another row (different aad)', () => {
    const sealer = sealerWith();
    const sealed = sealer.seal(SECRET, 'tenant-a|device-1');

    expect(() => sealer.open(sealed, 'tenant-a|device-2')).toThrow(SecretSealingError);
  });

  it('refuses a modified ciphertext, tag or iv', () => {
    const sealer = sealerWith();
    const sealed = sealer.seal(SECRET, 'x');
    for (const position of [0, 12, 28, sealed.bytes.length - 1]) {
      const tampered = Buffer.from(sealed.bytes);
      tampered[position] = (tampered[position] ?? 0) ^ 0xff;

      expect(() => sealer.open({ keyId: sealed.keyId, bytes: tampered }, 'x')).toThrow(
        SecretSealingError,
      );
    }
  });

  it('refuses an unknown key id and a truncated value', () => {
    const sealer = sealerWith();
    const sealed = sealer.seal(SECRET, 'x');

    expect(() => sealer.open({ keyId: 'other', bytes: sealed.bytes }, 'x')).toThrow(
      /not available/,
    );
    expect(() => sealer.open({ keyId: 'v1', bytes: sealed.bytes.subarray(0, 20) }, 'x')).toThrow(
      /malformed/,
    );
  });

  it('opens values sealed under an earlier key after rotation', () => {
    const oldKey = key();
    const before = new AesGcmSecretSealer(new Map([['v1', oldKey]]), 'v1');
    const sealed = before.seal(SECRET, 'x');
    const after = new AesGcmSecretSealer(
      new Map([
        ['v1', oldKey],
        ['v2', key()],
      ]),
      'v2',
    );

    expect(after.open(sealed, 'x').equals(SECRET)).toBe(true);
    expect(after.seal(SECRET, 'x').keyId).toBe('v2');
  });

  it('rejects a key of the wrong length and an active id that is not in the set', () => {
    expect(() => new AesGcmSecretSealer(new Map([['v1', randomBytes(16)]]), 'v1')).toThrow(
      /32 bytes/,
    );
    expect(() => new AesGcmSecretSealer(new Map([['v1', key()]]), 'v2')).toThrow(
      /not in the key set/,
    );
  });
});

describe('UnconfiguredSecretSealer', () => {
  it('fails loudly instead of storing a secret in the clear', () => {
    const sealer = new UnconfiguredSecretSealer();

    expect(() => sealer.seal()).toThrow(/No sealing key/);
    expect(() => sealer.open()).toThrow(/No sealing key/);
  });
});
