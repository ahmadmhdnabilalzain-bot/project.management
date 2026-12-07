import { describe, expect, it } from 'vitest';
import {
  ipHashOf,
  newSessionId,
  sessionHash,
  sessionRefOf,
  sha256Hex,
  sidHashPrefix,
  timingSafeEqualStrings,
} from './ids.js';

describe('session ids', () => {
  it('carries at least 256 random bits as base64url and never repeats', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newSessionId()));

    expect(ids.size).toBe(200);
    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(id, 'base64url')).toHaveLength(32);
    }
  });

  it('keys the store by the hash, which is not the id', () => {
    const id = newSessionId();

    expect(sessionHash(id)).toBe(sha256Hex(id));
    expect(sessionHash(id)).not.toContain(id);
    expect(sidHashPrefix(sessionHash(id))).toHaveLength(8);
  });

  it('derives a 16-character opaque ref from the hash', () => {
    const ref = sessionRefOf(sessionHash('a'));

    expect(ref).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(sessionRefOf(sessionHash('b'))).not.toBe(ref);
  });
});

describe('ipHashOf', () => {
  it('is stable for one pepper, differs across peppers and hides the address', () => {
    const a = ipHashOf('203.0.113.9', 'pepper-one-pepper-one');

    expect(ipHashOf('203.0.113.9', 'pepper-one-pepper-one')).toBe(a);
    expect(ipHashOf('203.0.113.9', 'pepper-two-pepper-two')).not.toBe(a);
    expect(a).not.toContain('203.0.113.9');
  });
});

describe('timingSafeEqualStrings', () => {
  it.each([
    ['same', 'same', true],
    ['same', 'other', false],
    ['', '', true],
    ['a', 'ab', false],
  ])('compares %s with %s', (left, right, expected) => {
    expect(timingSafeEqualStrings(left, right)).toBe(expected);
  });
});
