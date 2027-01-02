/** The shapes the purchasing routes answer with. The requests and the routes are in the contract. */
import { z } from 'zod';
import {
  LINE_MATERIALS,
  ORDER_MATERIALS,
  ORDER_STATUSES,
  RECEIPT_PROGRESS,
  REQUISITION_STATUSES,
  SUPPLIER_STATUSES,
} from './vocabulary.js';

const approval = {
  createdBy: z.uuid(),
  preparedBy: z.uuid(),
  submittedBy: z.uuid().nullable(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.iso.datetime().nullable(),
  decisionNote: z.string().nullable(),
  /** Send it back in `If-Match` (also in the `ETag` header). */
  rowVersion: z.number().int(),
};

export const supplierSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  tradeLicenceNumber: z.string().nullable(),
  licenceExpiresOn: z.iso.date().nullable(),
  taxNumber: z.string().nullable(),
  status: z.enum(SUPPLIER_STATUSES),
  rowVersion: z.number().int(),
});
export type Supplier = z.infer<typeof supplierSchema>;

export const requisitionSummarySchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  neededBy: z.iso.date(),
  purpose: z.string(),
  status: z.enum(REQUISITION_STATUSES),
  ...approval,
});
export type RequisitionSummary = z.infer<typeof requisitionSummarySchema>;
export const requisitionDetailSchema = requisitionSummarySchema.extend({
  lines: z.array(
    z.strictObject({
      id: z.uuid(),
      lineNo: z.number().int(),
      description: z.string(),
      unit: z.string(),
      quantity: z.string(),
      /** What live orders of the company already take. */
      ordered: z.string(),
    }),
  ),
});
export type RequisitionDetail = z.infer<typeof requisitionDetailSchema>;

export const orderSummarySchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  supplierId: z.uuid(),
  currency: z.string(),
  paymentTerms: z.string(),
  deliveryDate: z.iso.date(),
  deliveryPlace: z.string(),
  supplierCondition: z.string().nullable(),
  status: z.enum(ORDER_STATUSES),
  issuedAt: z.iso.datetime().nullable(),
  ...approval,
  /** `held`: a line has no approved material and no waiver, so the order is not issued (PU-9). */
  materialApproval: z.enum(ORDER_MATERIALS),
});
export type OrderSummary = z.infer<typeof orderSummarySchema>;
export const orderDetailSchema = orderSummarySchema.extend({
  /** In fils. Absent for a caller who does not see prices (PU-5), as are the line prices. */
  totalMinor: z.number().int().optional(),
  receipt: z.enum(RECEIPT_PROGRESS),
  receipts: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      deliveryLineId: z.uuid(),
      /** `null` when the delivery log is not there to answer. */
      deliveryRef: z.string().nullable(),
      quantity: z.string().nullable(),
    }),
  ),
  lines: z.array(
    z.strictObject({
      lineNo: z.number().int(),
      requisitionLineId: z.uuid(),
      description: z.string(),
      unit: z.string(),
      quantity: z.string(),
      unitPriceMinor: z.number().int().optional(),
      amountMinor: z.number().int().optional(),
      submittalId: z.uuid().nullable(),
      material: z.enum(LINE_MATERIALS),
      waiver: z.strictObject({ by: z.uuid(), at: z.iso.datetime(), reason: z.string() }).nullable(),
      /** On site and not refused, from the delivery log. */
      receivedQuantity: z.string(),
      /** Of that, what the material inspection accepted. */
      acceptedQuantity: z.string(),
    }),
  ),
});
export type OrderDetail = z.infer<typeof orderDetailSchema>;
