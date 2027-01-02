import { describe, expect, it } from 'vitest';
import { builtRateMinor, PER_UNIT_SCALE } from './build-up.js';
import { MAX_MINOR, parseDecimal } from './decimal.js';

const part = (quantity: string, unitCostMinor: bigint, upliftBp = 0n) => ({
  quantity: parseDecimal(quantity, PER_UNIT_SCALE) ?? 0n,
  unitCostMinor,
  upliftBp,
});

describe('a built-up rate', () => {
  it('adds the components with their wastage and burden', () => {
    // 1.05 m3 at 300.00 with 5 % wastage, 2.5 hours at 20.00 with 30 % burden, plant 12.34.
    const parts = [part('1.05', 30_000n, 500n), part('2.5', 2_000n, 3_000n), part('1', 1_234n)];
    expect(builtRateMinor(parts)).toBe(33_075n + 6_500n + 1_234n);
  });

  it('rounds the sum once, half up, and not each component', () => {
    const third = part('0.333333', 100n);
    expect(builtRateMinor([third, third, third])).toBe(100n);
    expect(builtRateMinor([part('0.5', 1n)])).toBe(1n);
    expect(builtRateMinor([part('0.499999', 1n)])).toBe(0n);
    expect(builtRateMinor([part('0.25', 1n), part('0.25', 1n)])).toBe(1n);
  });

  it('is nothing without components', () => {
    expect(builtRateMinor([])).toBe(0n);
  });

  it('refuses a rate past what the product holds', () => {
    expect(() => builtRateMinor([part('2', MAX_MINOR)])).toThrow(RangeError);
  });
});
