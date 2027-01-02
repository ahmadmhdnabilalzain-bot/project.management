/** Whole fils and basis points, exact: no binary floating point anywhere. */
import { CertificateError } from './errors.js';

export const BASIS_POINTS = 10_000n;

/** `numerator / denominator` rounded half-up. Both are not negative, the denominator above zero. */
export const halfUp = (numerator: bigint, denominator: bigint): bigint =>
  (2n * numerator + denominator) / (2n * denominator);

export function notNegative(value: bigint, field: string): bigint {
  if (value < 0n) throw new CertificateError('NEGATIVE', field);
  return value;
}

/** A rate in basis points: a whole number from nothing to the whole. */
export function basisPoints(value: number, field: string): bigint {
  if (!Number.isInteger(value) || value < 0 || value > Number(BASIS_POINTS)) {
    throw new CertificateError('RATE', field);
  }
  return BigInt(value);
}

/** `rate` of `amount`, rounded half-up. */
export const share = (amountMinor: bigint, rate: bigint): bigint =>
  halfUp(amountMinor * rate, BASIS_POINTS);

export const smaller = (a: bigint, b: bigint): bigint => (a < b ? a : b);
