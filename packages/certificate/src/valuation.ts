/** Spec 05 section 6.1: the cumulative valuation of an interim payment certificate. */
import { CertificateError } from './errors.js';
import { basisPoints, halfUp, notNegative, share, smaller } from './money.js';
import type { Retention, Valuation, ValuationInput } from './types.js';

const QUANTITY_SCALE = 10_000n;

/** Each line is rounded on its own, then added. */
function measuredWork({ measured, lumpSums }: ValuationInput): bigint {
  const byQuantity = measured.map(({ quantityE4, rateMinor }) =>
    halfUp(notNegative(quantityE4, 'quantity') * notNegative(rateMinor, 'rate'), QUANTITY_SCALE),
  );
  const byShare = lumpSums.map(({ valueMinor, completeBp }) =>
    share(notNegative(valueMinor, 'lump sum'), basisPoints(completeBp, 'share complete')),
  );
  return [...byQuantity, ...byShare].reduce((sum, line) => sum + line, 0n);
}

function materials({ materialsOnSite }: ValuationInput): bigint {
  if (materialsOnSite === null) return 0n;
  return share(
    notNegative(materialsOnSite.verifiedInvoicesMinor, 'material invoices'),
    basisPoints(materialsOnSite.rateBp, 'materials rate'),
  );
}

function retained(retention: Retention | null, gross: bigint, adjustedSum: bigint): bigint {
  if (retention === null) return 0n;
  const base = notNegative(retention.baseMinor ?? gross, 'retention base');
  const held = share(base, basisPoints(retention.rateBp, 'retention rate'));
  if (retention.capBp === null) return held;
  return smaller(held, share(adjustedSum, basisPoints(retention.capBp, 'retention cap')));
}

/** Worked as one exact fraction and rounded once; never above what was paid. */
function recovered({ advance }: ValuationInput, gross: bigint, adjustedSum: bigint): bigint {
  if (advance === null) return 0n;
  const paid = notNegative(advance.paidMinor, 'advance paid');
  const { recovery } = advance;
  if (recovery.method === 'pro_rata') {
    return smaller(paid, halfUp(paid * gross, adjustedSum));
  }
  const start = basisPoints(recovery.startBp, 'recovery start');
  const end = basisPoints(recovery.endBp, 'recovery end');
  if (end <= start) throw new CertificateError('ADVANCE_THRESHOLDS', 'recovery end');
  const past = gross * 10_000n - start * adjustedSum;
  if (past <= 0n) return 0n;
  return smaller(paid, halfUp(paid * past, (end - start) * adjustedSum));
}

export function valueCertificate(input: ValuationInput): Valuation {
  const adjustedSumMinor = input.contractSumMinor + input.approvedVariationsMinor;
  if (adjustedSumMinor <= 0n) throw new CertificateError('CONTRACT_SUM', 'adjusted contract sum');
  const measuredMinor = measuredWork(input);
  const materialsMinor = materials(input);
  const grossMinor =
    measuredMinor + materialsMinor + input.variationsValuedMinor + input.otherAdditionsMinor;
  if (grossMinor < 0n) throw new CertificateError('GROSS_NEGATIVE', 'gross valuation');
  const retentionMinor = retained(input.retention, grossMinor, adjustedSumMinor);
  const advanceRecoveredMinor = recovered(input, grossMinor, adjustedSumMinor);
  const netValuationMinor =
    grossMinor -
    retentionMinor -
    advanceRecoveredMinor -
    notNegative(input.backChargesMinor, 'back-charges') -
    notNegative(input.otherDeductionsMinor, 'other deductions');
  return {
    adjustedSumMinor,
    measuredMinor,
    materialsMinor,
    grossMinor,
    retentionMinor,
    advanceRecoveredMinor,
    advanceOutstandingMinor: (input.advance?.paidMinor ?? 0n) - advanceRecoveredMinor,
    netValuationMinor,
    netThisPeriodMinor:
      netValuationMinor - notNegative(input.previouslyCertifiedMinor, 'previously certified'),
  };
}
