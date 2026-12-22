import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptRefreshToken, encryptRefreshToken } from './refresh-token-crypto.js';

describe('refresh token encryption', () => {
  const key = randomBytes(32);
  const kid = randomUUID();
  const token = `rt-${randomBytes(8).toString('hex')}`;

  it('round-trips and never stores the plaintext', () => {
    const enc = encryptRefreshToken(token, key, kid, 'hash-a');
    expect(JSON.stringify(enc)).not.toContain(token);
    expect(enc.kid).toBe(kid);
    expect(decryptRefreshToken(enc, key, 'hash-a')).toBe(token);
  });

  it('is bound to the session: another session hash cannot decrypt it', () => {
    const enc = encryptRefreshToken(token, key, kid, 'hash-a');
    expect(() => decryptRefreshToken(enc, key, 'hash-b')).toThrow();
  });

  it('rejects a wrong key and any tampered byte', () => {
    const enc = encryptRefreshToken(token, key, kid, 'hash-a');
    expect(() => decryptRefreshToken(enc, randomBytes(32), 'hash-a')).toThrow();
    const flipped = Buffer.from(enc.ct, 'base64url');
    flipped[0] = (flipped[0] ?? 0) ^ 1;
    expect(() =>
      decryptRefreshToken({ ...enc, ct: flipped.toString('base64url') }, key, 'hash-a'),
    ).toThrow();
  });

  it('uses a fresh IV for every encryption', () => {
    const a = encryptRefreshToken(token, key, kid, 'hash-a');
    const b = encryptRefreshToken(token, key, kid, 'hash-a');
    expect(a.iv).not.toBe(b.iv);
  });
});
