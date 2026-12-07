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
  ['emirates-id', '784-1990-1234567-1'],
  ['emirates-id', '784199012345671'],
  ['emirates-id', 'id 784 1990 1234567 1 on file'],
  ['ipv4', '10.0.0.1'],
  ['ipv4', 'x-forwarded-for: 203.0.113.7, 10.0.0.1'],
  ['ipv6', '2001:db8::1'],
  ['ipv6', '::1'],
  ['ipv6', '2001:0db8:85a3:0000:0000:8a2e:0370:7334'],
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
  '784-1990-123456',
  '1784199012345671234',
  '1.1',
  '2.0',
  '300.1.1.1',
  '12:30:45',
  'std-lib',
];

describe('value blocklist (ADR-0018 O6 layer 2)', () => {
  it.each(BLOCKED)('blocks a value that looks like %s: %s', (name, value) => {
    expect(blockedValuePattern(value)).toBe(name);
  });

  it.each(CLEAN)('lets a normal S0 value through: %s', (value) => {
    expect(isBlockedValue(value)).toBe(false);
  });

  it('exempts server.address from the IP rule, and only that key', () => {
    expect(isBlockedValue('10.0.0.1', 'server.address')).toBe(false);
    expect(isBlockedValue('2001:db8::1', 'server.address')).toBe(false);
    expect(isBlockedValue('10.0.0.1', 'error.type')).toBe(true);
    expect(isBlockedValue('10.0.0.1')).toBe(true);
    // The exemption is for the IP rule only.
    expect(isBlockedValue('admin@example.test', 'server.address')).toBe(true);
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
