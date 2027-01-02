import { describe, expect, it } from 'vitest';
import { termsInForce } from './term-in-force.js';

const row = (id: string, effectiveFrom: string, createdAt: string, key = 'a') => ({
  id,
  key,
  effectiveFrom,
  createdAt: new Date(createdAt),
});

describe('termsInForce', () => {
  const rows = [
    row('first', '2027-01-01', '2027-01-01T08:00:00Z'),
    row('amended', '2027-03-01', '2027-02-01T08:00:00Z'),
    row('corrected', '2027-03-01', '2027-02-02T08:00:00Z'),
    row('other', '2027-01-01', '2027-01-01T08:00:00Z', 'b'),
  ];
  const held = (on: string) => termsInForce(rows, on).get('a')?.id;

  it('takes the latest statement effective by the day, and the newer of two of one day', () => {
    expect(held('2026-12-31')).toBeUndefined();
    expect(held('2027-02-28')).toBe('first');
    expect(held('2027-03-01')).toBe('corrected');
    expect(termsInForce(rows, '2027-03-01').get('b')?.id).toBe('other');
  });

  it('does not depend on the order of the rows', () => {
    expect(termsInForce([...rows].reverse(), '2027-04-01').get('a')?.id).toBe('corrected');
  });
});
