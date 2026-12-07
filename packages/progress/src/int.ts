import { inputInvalid } from './errors.js';

/**
 * Integer discipline (design DD-1): every progress figure is an integer. These guards sit at the
 * edge of every public function, so a float, `NaN` or `Infinity` fails loudly with the field name
 * instead of drifting into a total.
 */
export function assertInt(value: unknown, field: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw inputInvalid(field, 'must be a safe integer');
  }
}

export function assertIntInRange(
  value: unknown,
  field: string,
  min: number,
  max: number,
): asserts value is number {
  assertInt(value, field);
  if (value < min || value > max) {
    throw inputInvalid(field, `must be between ${min} and ${max}`);
  }
}

/**
 * `roundHalfUpDiv(a, b) = floor((2a + b) / (2b))` for `a >= 0` and `b > 0` (design §2.1).
 * Ties round up: 1,234.5 becomes 1,235. Exact for any size, because it works in `bigint`.
 */
export function roundHalfUpDiv(a: bigint, b: bigint): bigint {
  if (a < 0n) throw inputInvalid('numerator', 'must not be negative');
  if (b <= 0n) throw inputInvalid('denominator', 'must be positive');
  return (2n * a + b) / (2n * b);
}

/** `round(a * b / c)` half up, with the product formed in `bigint` so it cannot overflow. */
export function mulDivRound(a: number, b: number, c: number): number {
  assertInt(a, 'a');
  assertInt(b, 'b');
  assertInt(c, 'c');
  return Number(roundHalfUpDiv(BigInt(a) * BigInt(b), BigInt(c)));
}
