import { PayrollError } from './errors.js';

/** 100% in basis points. */
export const WHOLE_BP = 10_000;

/** An exact amount of fils, kept as a fraction so that a pay part is rounded once (design §5). */
export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

export const ZERO: Fraction = { num: 0n, den: 1n };

function gcd(a: bigint, b: bigint): bigint {
  return b === 0n ? a : gcd(b, a % b);
}

/** `factors / divisors`, formed in `bigint` so that no product can overflow. */
export function fraction(factors: readonly number[], divisors: readonly number[]): Fraction {
  const product = (values: readonly number[]): bigint =>
    values.reduce((total, value) => total * BigInt(value), 1n);
  const num = product(factors);
  const den = product(divisors);
  if (num < 0n || den <= 0n) throw new PayrollError('amount', 'must not be negative or undefined');
  return { num, den };
}

export function add(a: Fraction, b: Fraction): Fraction {
  const num = a.num * b.den + b.num * a.den;
  const den = a.den * b.den;
  const divisor = gcd(num, den);
  return { num: num / divisor, den: den / divisor };
}

/** Rounds half up to whole fils. */
export function toFils({ num, den }: Fraction): number {
  return Number((2n * num + den) / (2n * den));
}
