import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { blockedValuePattern, isBlockedValue } from './value-blocklist.js';

// Canary values are fabricated: none is a real credential, address or number.
const BLOCKED: [string, string][] = [
  ['bearer-token', 'Bearer abcDEF123456.token-value'],
  ['bearer-token', 'authorization: bearer ZZZZZZZZZZZZ'],
  ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl'],
  ['email', 'canary.person@example.test'],
  ['uae-phone', '+971 50 123 4567'],
  ['uae-phone', '00971501234567'],
  ['uae-phone', '+971-4-123-4567'],
  ['uae-phone', '050 123 4567'],
  ['iban', 'AE070331234567890123456'],
  ['iban', 'AE07 0331 2345 6789 0123 456'],
  ['iban', 'GB82WEST12345698765432'],
  ['presigned-signature', 'https://bucket.example.test/o?X-Amz-Signature=abc123def'],
  ['presigned-signature', 'sig=abc123'],
  ['presigned-signature', 'a=1&Signature=zzz'],
];

const CLEAN = [
  '/v1/projects/{projectId}',
  'GET',
  'pm.event.type',
  'document.approved.v1',
  'transient_failure',
  'HANDLER_RETRYABLE',
  'db.collection.name',
  'SELECT',
  '23',
  'a Bearer of news',
  'sign here',
];

describe('value blocklist (ADR-0018 O6 layer 2)', () => {
  it.each(BLOCKED)('blocks a value that looks like %s: %s', (name, value) => {
    expect(blockedValuePattern(value)).toBe(name);
  });

  it.each(CLEAN)('lets a normal S0 value through: %s', (value) => {
    expect(isBlockedValue(value)).toBe(false);
  });

  it('blocks a pattern embedded in longer text', () => {
    expect(isBlockedValue(`failed for user x ${BLOCKED[3]?.[1] ?? ''} on retry`)).toBe(true);
  });

  it('stays linear on hostile long input', () => {
    const hostile = [
      'a'.repeat(200_000),
      'Bearer '.repeat(30_000),
      `${'a.'.repeat(100_000)}@`,
      '+971 '.repeat(40_000),
      `X-Amz-${'a-'.repeat(100_000)}`,
    ];
    const start = Date.now();
    for (const value of hostile) {
      isBlockedValue(value);
    }
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  it('never throws, whatever the string', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (value) => {
        expect(() => isBlockedValue(value)).not.toThrow();
      }),
    );
  });
});
