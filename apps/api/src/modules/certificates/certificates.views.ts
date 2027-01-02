/** From rows to the wire shapes. Amounts are bounded on the way in, so a number holds each. */
import type { CertificateDetail, CertificateStatus, CertificateSummary } from '@pm/contracts';
import type { paymentCertificate, paymentCertificateLine } from './persistence/schema.js';

export type CertificateRow = typeof paymentCertificate.$inferSelect;
export type LineRow = typeof paymentCertificateLine.$inferSelect;

export const summaryOf = (row: CertificateRow): CertificateSummary => ({
  id: row.id,
  contractId: row.contractId,
  certificateNo: row.certificateNo,
  periodEnd: row.periodEnd,
  status: row.status as CertificateStatus,
  currency: row.currency,
  netValuationMinor: Number(row.netValuationMinor),
  netThisPeriodMinor: Number(row.netThisPeriodMinor),
});

export const figuresOf = (row: CertificateRow): CertificateDetail['figures'] => ({
  approvedVariationsMinor: Number(row.approvedVariationsMinor),
  variationsValuedMinor: Number(row.variationsValuedMinor),
  materialsInvoicesMinor: Number(row.materialsInvoicesMinor),
  materialsRateBp: row.materialsRateBp,
  otherAdditionsMinor: Number(row.otherAdditionsMinor),
  advancePaidMinor: Number(row.advancePaidMinor),
  backChargesMinor: Number(row.backChargesMinor),
  otherDeductionsMinor: Number(row.otherDeductionsMinor),
});

export const detailOf = (row: CertificateRow, lines: readonly LineRow[]): CertificateDetail => ({
  ...summaryOf(row),
  billId: row.billId,
  issuedAt: row.issuedAt?.toISOString() ?? null,
  rowVersion: row.rowVersion,
  figures: figuresOf(row),
  totals: {
    contractSumMinor: Number(row.contractSumMinor),
    adjustedSumMinor: Number(row.adjustedSumMinor),
    measuredMinor: Number(row.measuredMinor),
    materialsMinor: Number(row.materialsMinor),
    grossMinor: Number(row.grossMinor),
    retentionMinor: Number(row.retentionMinor),
    advanceRecoveredMinor: Number(row.advanceRecoveredMinor),
    netValuationMinor: Number(row.netValuationMinor),
    previouslyCertifiedMinor: Number(row.previouslyCertifiedMinor),
    netThisPeriodMinor: Number(row.netThisPeriodMinor),
  },
  lines: lines.map((line) => ({
    itemId: line.itemId,
    itemNo: line.itemNo,
    descriptionEn: line.descriptionEn,
    descriptionAr: line.descriptionAr,
    unit: line.unit,
    measured: line.measured,
    quantity: line.quantity,
    priceMinor: line.priceMinor === null ? null : Number(line.priceMinor),
    doneQuantity: line.doneQuantity,
    completeBp: line.completeBp,
    valueMinor: Number(line.valueMinor),
  })),
});
