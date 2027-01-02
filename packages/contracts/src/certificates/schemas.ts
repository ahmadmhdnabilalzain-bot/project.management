/**
 * Wire shapes of payment certificates (`docs/design/commercial.md`, C-7). Everything here belongs
 * to the contractor that raised the certificate: no other company is ever answered any of it
 * (L-062). Amounts are whole fils.
 */
import { z } from 'zod';
import {
  CERTIFICATE_AMOUNT_MAX,
  CERTIFICATE_LINES_MAX,
  CERTIFICATE_QUANTITY,
  CERTIFICATE_STATUSES,
} from './values.js';

const amount = z.int().min(0).max(CERTIFICATE_AMOUNT_MAX);
const signed = z.int().min(-CERTIFICATE_AMOUNT_MAX).max(CERTIFICATE_AMOUNT_MAX);
const basisPoints = z.int().min(0).max(10_000);

export const createCertificateSchema = z.strictObject({
  contractId: z.uuid(),
  billId: z.uuid(),
  periodEnd: z.iso.date(),
});
export type CreateCertificate = z.infer<typeof createCertificateSchema>;

/** What the contractor states beside the measured work. Everything is cumulative to date. */
export const certificateFiguresSchema = z.strictObject({
  approvedVariationsMinor: signed,
  variationsValuedMinor: signed,
  materialsInvoicesMinor: amount,
  /** Share of the material invoices the contract pays before the material is fixed. */
  materialsRateBp: basisPoints,
  otherAdditionsMinor: amount,
  advancePaidMinor: amount,
  backChargesMinor: amount,
  otherDeductionsMinor: amount,
});
export type CertificateFigures = z.infer<typeof certificateFiguresSchema>;

const progress = z
  .strictObject({
    itemId: z.uuid(),
    /** For a measured item: the quantity done to date. */
    doneQuantity: z.string().regex(CERTIFICATE_QUANTITY).optional(),
    /** For a lump sum or a provisional sum: the share complete. */
    completeBp: basisPoints.optional(),
  })
  .refine((line) => (line.doneQuantity === undefined) !== (line.completeBp === undefined), {
    error: 'states a quantity or a share complete, not both',
  });

/** The whole draft as it should stand; a line that is not sent keeps its progress. */
export const saveCertificateSchema = z.strictObject({
  periodEnd: z.iso.date(),
  figures: certificateFiguresSchema,
  lines: z.array(progress).max(CERTIFICATE_LINES_MAX),
});
export type SaveCertificate = z.infer<typeof saveCertificateSchema>;

export const certificateTotalsSchema = z.strictObject({
  contractSumMinor: amount,
  adjustedSumMinor: amount,
  measuredMinor: amount,
  materialsMinor: amount,
  grossMinor: amount,
  retentionMinor: amount,
  advanceRecoveredMinor: amount,
  netValuationMinor: signed,
  previouslyCertifiedMinor: signed,
  netThisPeriodMinor: signed,
});
export type CertificateTotals = z.infer<typeof certificateTotalsSchema>;

export const certificateLineSchema = z.strictObject({
  itemId: z.uuid(),
  itemNo: z.string(),
  descriptionEn: z.string(),
  descriptionAr: z.string(),
  unit: z.string(),
  measured: z.boolean(),
  /** The quantity of the bill. */
  quantity: z.string(),
  /** The rate of a measured item, or the sum of any other; null while it has no price. */
  priceMinor: amount.nullable(),
  doneQuantity: z.string().nullable(),
  completeBp: z.int().nullable(),
  valueMinor: amount,
});
export type CertificateLine = z.infer<typeof certificateLineSchema>;

export const certificateSummarySchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  certificateNo: z.int(),
  periodEnd: z.iso.date(),
  status: z.enum(CERTIFICATE_STATUSES),
  currency: z.string(),
  netValuationMinor: signed,
  netThisPeriodMinor: signed,
});
export type CertificateSummary = z.infer<typeof certificateSummarySchema>;

export const certificateListSchema = z.strictObject({
  items: z.array(certificateSummarySchema),
});
export type CertificateList = z.infer<typeof certificateListSchema>;

export const certificateDetailSchema = certificateSummarySchema.extend({
  billId: z.uuid(),
  issuedAt: z.iso.datetime().nullable(),
  rowVersion: z.int(),
  figures: certificateFiguresSchema,
  totals: certificateTotalsSchema,
  lines: z.array(certificateLineSchema),
});
export type CertificateDetail = z.infer<typeof certificateDetailSchema>;
