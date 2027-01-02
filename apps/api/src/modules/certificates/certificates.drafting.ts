/** What a draft holds, worked out from the bill, the certificate before it and the figures. */
import { randomUUID } from 'node:crypto';
import type { CertificateFigures } from '@pm/contracts';
import type { pricedItems } from './certificates.repository.js';
import { type CertificateBasis, lineValue, valuationOf } from './certificates.valuation.js';
import type { LineRow } from './certificates.views.js';

export const NO_FIGURES: CertificateFigures = {
  approvedVariationsMinor: 0,
  variationsValuedMinor: 0,
  materialsInvoicesMinor: 0,
  materialsRateBp: 0,
  otherAdditionsMinor: 0,
  advancePaidMinor: 0,
  backChargesMinor: 0,
  otherDeductionsMinor: 0,
};

const stored = (figures: CertificateFigures) => ({
  approvedVariationsMinor: BigInt(figures.approvedVariationsMinor),
  variationsValuedMinor: BigInt(figures.variationsValuedMinor),
  materialsInvoicesMinor: BigInt(figures.materialsInvoicesMinor),
  materialsRateBp: figures.materialsRateBp,
  otherAdditionsMinor: BigInt(figures.otherAdditionsMinor),
  advancePaidMinor: BigInt(figures.advancePaidMinor),
  backChargesMinor: BigInt(figures.backChargesMinor),
  otherDeductionsMinor: BigInt(figures.otherDeductionsMinor),
});

export const computed = (
  basis: CertificateBasis,
  figures: CertificateFigures,
  lines: Parameters<typeof valuationOf>[2],
) => {
  const valuation = valuationOf(basis, figures, lines);
  return {
    ...stored(figures),
    contractSumMinor: basis.contractSumMinor,
    retentionBp: basis.retentionBp,
    retentionCapBp: basis.retentionCapBp,
    previouslyCertifiedMinor: basis.previouslyCertifiedMinor,
    adjustedSumMinor: valuation.adjustedSumMinor,
    measuredMinor: valuation.measuredMinor,
    materialsMinor: valuation.materialsMinor,
    grossMinor: valuation.grossMinor,
    retentionMinor: valuation.retentionMinor,
    advanceRecoveredMinor: valuation.advanceRecoveredMinor,
    netValuationMinor: valuation.netValuationMinor,
    netThisPeriodMinor: valuation.netThisPeriodMinor,
  };
};

interface Placement {
  readonly tenantId: string;
  readonly projectId: string;
  readonly ownerOrgId: string;
  readonly certificateId: string;
}

/** One line for each item of the bill, with the progress the certificate before it had reached. */
export function draftLines(
  placement: Placement,
  items: Awaited<ReturnType<typeof pricedItems>>,
  carried: ReadonlyMap<string, LineRow>,
) {
  return items.map(({ item, priceMinor }, index) => {
    const measured = item.kind === 'measured';
    const before = carried.get(item.lineageId);
    const progress = {
      measured,
      priceMinor: priceMinor === null ? null : BigInt(priceMinor),
      doneQuantity: measured ? (before?.doneQuantity ?? '0') : null,
      completeBp: measured ? null : (before?.completeBp ?? 0),
    };
    return {
      ...placement,
      ...progress,
      id: randomUUID(),
      itemId: item.id,
      lineageId: item.lineageId,
      sortNo: index + 1,
      itemNo: item.itemNo,
      descriptionEn: item.descriptionEn,
      descriptionAr: item.descriptionAr,
      unit: item.unit,
      quantity: item.quantity,
      valueMinor: lineValue(progress),
    };
  });
}
