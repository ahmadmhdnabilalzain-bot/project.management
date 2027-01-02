import { describe, expect, it } from 'vitest';
import { amountMinor, formatDecimal, MAX_MINOR, parseDecimal } from './decimal.js';

describe('parseDecimal', () => {
  it.each([
    ['12', 4, 120000n],
    ['12.5', 4, 125000n],
    ['1,234.5000', 4, 12345000n],
    ['١٢٫٥', 4, 125000n],
    ['0.10000', 2, 10n],
  ])('reads %s at scale %i exactly', (text, scale, expected) => {
    expect(parseDecimal(text, scale)).toBe(expected);
  });

  it.each(['', 'abc', '-1', '1.2.3', '1e3', '12.34567', '1,23'])('refuses %j', (text) => {
    expect(parseDecimal(text, 4)).toBeUndefined();
  });

  it('refuses more digits than the column holds', () => {
    expect(parseDecimal('123456789012345', 4)).toBeUndefined();
  });

  it('writes a scaled number back without trailing zeros', () => {
    expect(formatDecimal(125000n, 4)).toBe('12.5');
    expect(formatDecimal(120000n, 4)).toBe('12');
    expect(formatDecimal(1n, 4)).toBe('0.0001');
  });
});

describe('amountMinor', () => {
  it('multiplies a quantity of four decimals by a rate and rounds half up once', () => {
    expect(amountMinor(125000n, 10000n)).toBe(125000n); // 12.5 × AED 100
    expect(amountMinor(5000n, 1n)).toBe(1n); // 0.5 × 1 fils
    expect(amountMinor(4999n, 1n)).toBe(0n);
  });

  it('is exact where a floating number is not', () => {
    expect(amountMinor(parseDecimal('1.005', 4) ?? 0n, 100n)).toBe(101n);
  });

  it('refuses an amount past the bound', () => {
    expect(() => amountMinor(100_000_000n, MAX_MINOR)).toThrow(RangeError);
  });
});
