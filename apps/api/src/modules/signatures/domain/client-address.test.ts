import { describe, expect, it } from 'vitest';
import { truncateAddress } from './client-address.js';

describe('the part of a client address that is kept readable', () => {
  it.each([
    ['203.0.113.77', '203.0.113.0/24'],
    ['::ffff:203.0.113.77', '203.0.113.0/24'],
    ['2001:db8:85a3:8d3:1319:8a2e:370:7348', '2001:db8:85a3::/48'],
    ['2001:db8::1', '2001:db8:0::/48'],
    ['::1', '0:0:0::/48'],
  ])('keeps only the network of %s', (address, expected) => {
    expect(truncateAddress(address)).toBe(expected);
  });

  it.each(['', 'unknown', '999.1.1.1', '203.0.113.77:443'])('refuses %j', (address) => {
    expect(() => truncateAddress(address)).toThrow(/address/);
  });
});
