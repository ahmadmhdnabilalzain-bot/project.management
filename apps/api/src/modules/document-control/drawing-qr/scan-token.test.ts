import { describe, expect, it } from 'vitest';
import { isScanToken, newScanToken, scanTokenHash } from './scan-token.js';

describe('a scan token', () => {
  it('is 128 random bits that fit in an address', () => {
    const tokens = new Set(Array.from({ length: 1000 }, newScanToken));

    expect(tokens.size).toBe(1000);
    for (const token of tokens) expect(Buffer.from(token, 'base64url')).toHaveLength(16);
    expect([...tokens].every(isScanToken)).toBe(true);
  });

  it.each(['', 'short', `${'a'.repeat(21)}=`, 'a'.repeat(23), '../../etc/passwd'])(
    'is not %j',
    (value) => {
      expect(isScanToken(value)).toBe(false);
    },
  );

  it('is kept only as its SHA-256', () => {
    expect(scanTokenHash('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});
