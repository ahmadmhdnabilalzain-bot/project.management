import { CertificateError } from './errors.js';
import { basisPoints, notNegative, share, smaller } from './money.js';

/** R-17: what has accrued by a date. It is a forecast until a certificate deducts it. */
export function accruedDelayDamages(input: {
  readonly perDayMinor: bigint;
  readonly daysLate: number;
  /** Of the adjusted contract sum; null where the contract states no cap. */
  readonly capBp: number | null;
  readonly adjustedSumMinor: bigint;
}): bigint {
  if (!Number.isInteger(input.daysLate)) {
    throw new CertificateError('NOT_WHOLE', 'days late');
  }
  const accrued =
    notNegative(input.perDayMinor, 'damages per day') *
    notNegative(BigInt(input.daysLate), 'days late');
  if (input.capBp === null) return accrued;
  const cap = share(input.adjustedSumMinor, basisPoints(input.capBp, 'damages cap'));
  return smaller(accrued, cap);
}
