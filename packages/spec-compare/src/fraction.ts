import { SpecCompareError } from './errors.js';

/** An exact fraction. The denominator is always positive. */
export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

/** The exact value of the shortest decimal form of `value`: 0.1 is one tenth, not its binary neighbour. */
export function fromNumber(value: number): Fraction {
  const match = DECIMAL.exec(String(value));
  if (match === null) {
    throw new SpecCompareError(`not a finite number: ${String(value)}`);
  }
  const [, sign = '', whole = '', decimals = '', exponent = '0'] = match;
  const digits = BigInt(`${sign}${whole}${decimals}`);
  const shift = Number(exponent) - decimals.length;
  return shift >= 0
    ? { num: digits * 10n ** BigInt(shift), den: 1n }
    : { num: digits, den: 10n ** BigInt(-shift) };
}

export function times(a: Fraction, b: Fraction): Fraction {
  return { num: a.num * b.num, den: a.den * b.den };
}

/** Negative, zero or positive, as `a` is smaller than, equal to or larger than `b`. */
export function order(a: Fraction, b: Fraction): number {
  const difference = a.num * b.den - b.num * a.den;
  if (difference === 0n) return 0;
  return difference > 0n ? 1 : -1;
}
