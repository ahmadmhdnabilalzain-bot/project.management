import { describe, expect, it } from 'vitest';
import { ProgressError } from './errors.js';
import { assertInt, assertIntInRange, mulDivRound, roundHalfUpDiv } from './int.js';

describe('roundHalfUpDiv', () => {
  it('rounds_half_up_to_basis_point', () => {
    expect(roundHalfUpDiv(123_450n, 100n)).toBe(1235n);
    expect(roundHalfUpDiv(123_449n, 100n)).toBe(1234n);
    expect(roundHalfUpDiv(123_451n, 100n)).toBe(1235n);
  });

  it('is exact for values beyond 2^53', () => {
    const big = 10n ** 20n;
    expect(roundHalfUpDiv(big + 5n, 10n)).toBe(big / 10n + 1n);
    expect(roundHalfUpDiv(big + 4n, 10n)).toBe(big / 10n);
  });

  it('handles zero and exact quotients', () => {
    expect(roundHalfUpDiv(0n, 7n)).toBe(0n);
    expect(roundHalfUpDiv(14n, 7n)).toBe(2n);
  });

  it('rejects a negative numerator and a non-positive denominator', () => {
    expect(() => roundHalfUpDiv(-1n, 1n)).toThrow(ProgressError);
    expect(() => roundHalfUpDiv(1n, 0n)).toThrow(ProgressError);
  });
});

describe('integer guards', () => {
  it('no function accepts a float: non-integers, NaN and Infinity are refused', () => {
    for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53, '1', null, undefined]) {
      expect(() => {
        assertInt(bad, 'x');
      }).toThrow(expect.objectContaining({ code: 'PROGRESS_INPUT_INVALID' }) as Error);
    }
  });

  it('enforces an inclusive range', () => {
    expect(() => {
      assertIntInRange(0, 'x', 0, 10);
    }).not.toThrow();
    expect(() => {
      assertIntInRange(10, 'x', 0, 10);
    }).not.toThrow();
    expect(() => {
      assertIntInRange(11, 'x', 0, 10);
    }).toThrow(ProgressError);
    expect(() => {
      assertIntInRange(-1, 'x', 0, 10);
    }).toThrow(ProgressError);
  });

  it('mulDivRound forms the product without overflow', () => {
    expect(mulDivRound(9_000_000_000_000, 1_000_000, 9_000_000_000_000)).toBe(1_000_000);
    expect(mulDivRound(1, 1_000_000, 3)).toBe(333_333);
    expect(mulDivRound(2, 1_000_000, 3)).toBe(666_667);
  });
});
