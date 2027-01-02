import { z } from 'zod';
import { visibleTextSchema } from '../visible-text.js';

/**
 * Fees a company paid an authority for a visit (design `authority-approvals-and-inspections.md`
 * §2.6.4, AA-8). A charge is private to the company that paid it: nobody else reads that it exists.
 */
export const AUTHORITY_CHARGE_KINDS = [
  'inspection_fee',
  'reinspection_fee',
  'late_request_fee',
] as const;
export const authorityChargeKindSchema = z.enum(AUTHORITY_CHARGE_KINDS);
export type AuthorityChargeKind = z.infer<typeof authorityChargeKindSchema>;

export const authorityChargeInputSchema = z.strictObject({
  /** In fils, typed from the receipt and never computed. */
  amountMinor: z.int().min(1),
  currency: z.literal('AED'),
  receiptNo: visibleTextSchema(100).optional(),
  paidOn: z.iso.date().optional(),
  reimbursable: z.boolean().default(false),
});
export type AuthorityChargeInput = z.infer<typeof authorityChargeInputSchema>;

export const authorityChargeSchema = z.strictObject({
  kind: authorityChargeKindSchema,
  inspectionId: z.uuid(),
  amountMinor: z.int(),
  currency: z.literal('AED'),
  receiptNo: z.string().nullable(),
  paidOn: z.iso.date().nullable(),
  reimbursable: z.boolean(),
  /** To send back as `If-Match` when the fee is corrected. */
  rowVersion: z.int(),
});
export type AuthorityCharge = z.infer<typeof authorityChargeSchema>;

/** Only the caller's own company's charges. */
export const authorityChargeListSchema = z.strictObject({
  items: z.array(authorityChargeSchema),
  mayRecord: z.boolean(),
});
export type AuthorityChargeList = z.infer<typeof authorityChargeListSchema>;
