/** From stored lines and figures to the totals of a certificate, through `@pm/certificate`. */
import { CERTIFICATE_AMOUNT_MAX, type CertificateFigures } from '@pm/contracts';
import { CertificateError, type Valuation, valueCertificate } from '@pm/certificate';
import { figuresInvalid } from './certificates.errors.js';

export interface PricedProgress {
  readonly measured: boolean;
  readonly priceMinor: bigint | null;
  readonly doneQuantity: string | null;
  readonly completeBp: number | null;
}

/** A decimal with at most four places, as ten-thousandths. */
export function toE4(quantity: string): bigint {
  const [whole = '0', fraction = ''] = quantity.split('.');
  return BigInt(whole) * 10_000n + BigInt(fraction.padEnd(4, '0'));
}

const measuredOf = (line: PricedProgress) => ({
  quantityE4: toE4(line.doneQuantity ?? '0'),
  rateMinor: line.priceMinor ?? 0n,
});

const lumpSumOf = (line: PricedProgress) => ({
  valueMinor: line.priceMinor ?? 0n,
  completeBp: line.completeBp ?? 0,
});

/** The value to date of one line, rounded as the total rounds it. */
export function lineValue(line: PricedProgress): bigint {
  const empty = {
    contractSumMinor: 1n,
    approvedVariationsMinor: 0n,
    materialsOnSite: null,
    variationsValuedMinor: 0n,
    otherAdditionsMinor: 0n,
    retention: null,
    advance: null,
    backChargesMinor: 0n,
    otherDeductionsMinor: 0n,
    previouslyCertifiedMinor: 0n,
  };
  return valueCertificate({
    ...empty,
    measured: line.measured ? [measuredOf(line)] : [],
    lumpSums: line.measured ? [] : [lumpSumOf(line)],
  }).measuredMinor;
}

export interface CertificateBasis {
  readonly contractSumMinor: bigint;
  readonly retentionBp: number | null;
  readonly retentionCapBp: number | null;
  readonly previouslyCertifiedMinor: bigint;
}

const LIMIT = BigInt(CERTIFICATE_AMOUNT_MAX);

export function valuationOf(
  basis: CertificateBasis,
  figures: CertificateFigures,
  lines: readonly PricedProgress[],
): Valuation {
  let valuation: Valuation;
  try {
    valuation = valueCertificate({
      contractSumMinor: basis.contractSumMinor,
      approvedVariationsMinor: BigInt(figures.approvedVariationsMinor),
      measured: lines.filter((line) => line.measured).map(measuredOf),
      lumpSums: lines.filter((line) => !line.measured).map(lumpSumOf),
      materialsOnSite: {
        verifiedInvoicesMinor: BigInt(figures.materialsInvoicesMinor),
        rateBp: figures.materialsRateBp,
      },
      variationsValuedMinor: BigInt(figures.variationsValuedMinor),
      otherAdditionsMinor: BigInt(figures.otherAdditionsMinor),
      retention:
        basis.retentionBp === null
          ? null
          : { rateBp: basis.retentionBp, capBp: basis.retentionCapBp },
      advance: {
        paidMinor: BigInt(figures.advancePaidMinor),
        recovery: { method: 'pro_rata' },
      },
      backChargesMinor: BigInt(figures.backChargesMinor),
      otherDeductionsMinor: BigInt(figures.otherDeductionsMinor),
      previouslyCertifiedMinor: basis.previouslyCertifiedMinor,
    });
  } catch (error) {
    // The package names a field and never a value; the caller is told no more than that.
    if (error instanceof CertificateError) throw figuresInvalid();
    throw error;
  }
  const beyond = Object.values(valuation).some((value: bigint) => value > LIMIT || value < -LIMIT);
  if (beyond) throw figuresInvalid();
  return valuation;
}
