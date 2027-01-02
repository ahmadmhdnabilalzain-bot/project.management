/**
 * Wire shapes of subcontracts and back-charges (`docs/design/commercial.md`, C-6). Everything here
 * is the main contractor's money: only it is ever answered any of these (L-055).
 */
import { z } from 'zod';
import { BACK_CHARGE_ANSWERS, BACK_CHARGE_STATUSES, SUBCONTRACT_PRICING } from './values.js';

export const SUBCONTRACT_LIST_MAX = 200;
export const SUBCONTRACT_TEXT_MAX = 2000;
/** Whole fils, well inside an exact integer. */
export const SUBCONTRACT_AMOUNT_MAX = 9_000_000_000_000_000;

const text = z.string().trim().min(1).max(SUBCONTRACT_TEXT_MAX);
const amount = z.int().min(1).max(SUBCONTRACT_AMOUNT_MAX);
const currency = z.string().regex(/^[A-Z]{3}$/);
const days = z.int().min(1).max(365);

export const subcontractTermsSchema = z
  .strictObject({
    pricing: z.enum(SUBCONTRACT_PRICING),
    scope: text,
    payWhenPaid: z.boolean(),
    /** Pay-when-paid never waits longer than this (R-20). */
    longStopDays: days.optional(),
    /** How long the subcontractor has to answer a back-charge. No default (R-46). */
    backChargeResponseDays: days.optional(),
  })
  .refine((terms) => terms.payWhenPaid === (terms.longStopDays !== undefined), {
    path: ['longStopDays'],
    error: 'is given exactly when payment waits for the client',
  });
export type SubcontractTermsInput = z.infer<typeof subcontractTermsSchema>;

/** One version of the terms; the newest is in force. */
export const subcontractTermsVersionSchema = z.strictObject({
  id: z.uuid(),
  pricing: z.enum(SUBCONTRACT_PRICING),
  scope: z.string(),
  payWhenPaid: z.boolean(),
  longStopDays: z.int().nullable(),
  backChargeResponseDays: z.int().nullable(),
  recordedAt: z.iso.datetime(),
});
export type SubcontractTermsVersion = z.infer<typeof subcontractTermsVersionSchema>;

export const raiseBackChargeSchema = z.strictObject({
  cause: text,
  /** What shows it: a report, a non-conformance number, dated photos (R-22). */
  evidence: text,
  costedBasis: text,
  amountMinor: amount,
  currency,
});
export type RaiseBackCharge = z.infer<typeof raiseBackChargeSchema>;

export const notifyBackChargeSchema = z.strictObject({ notifiedOn: z.iso.date() });
export type NotifyBackCharge = z.infer<typeof notifyBackChargeSchema>;

export const answerBackChargeSchema = z
  .strictObject({
    status: z.enum(BACK_CHARGE_ANSWERS),
    answeredOn: z.iso.date(),
    note: text,
    agreedAmountMinor: amount.optional(),
  })
  .refine((answer) => (answer.status === 'agreed') === (answer.agreedAmountMinor !== undefined), {
    path: ['agreedAmountMinor'],
    error: 'is given exactly when the charge is agreed',
  });
export type AnswerBackCharge = z.infer<typeof answerBackChargeSchema>;

export const withdrawBackChargeSchema = z.strictObject({ reason: text });
export type WithdrawBackCharge = z.infer<typeof withdrawBackChargeSchema>;

const backChargeSummary = {
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(BACK_CHARGE_STATUSES),
  cause: z.string(),
  amountMinor: z.int(),
  agreedAmountMinor: z.int().nullable(),
  currency: z.string(),
  responseDueOn: z.iso.date().nullable(),
};

export const backChargeSummarySchema = z.strictObject(backChargeSummary);
export type BackChargeSummary = z.infer<typeof backChargeSummarySchema>;

export const backChargeDetailSchema = z.strictObject({
  ...backChargeSummary,
  contractId: z.uuid(),
  evidence: z.string(),
  costedBasis: z.string(),
  raisedAt: z.iso.datetime(),
  notifiedOn: z.iso.date().nullable(),
  answeredOn: z.iso.date().nullable(),
  answerNote: z.string().nullable(),
  withdrawnReason: z.string().nullable(),
  rowVersion: z.int().min(1),
  canChange: z.boolean(),
  canNotify: z.boolean(),
  canAnswer: z.boolean(),
  canWithdraw: z.boolean(),
});
export type BackChargeDetail = z.infer<typeof backChargeDetailSchema>;

/** What a create answers: no amount and no text is kept for a replay. */
export const subcontractCreatedSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string().nullable(),
});
export type SubcontractCreated = z.infer<typeof subcontractCreatedSchema>;

const header = {
  contractId: z.uuid(),
  reference: z.string(),
  title: z.string().nullable(),
  /** The record-only subcontractor, where the register names one. */
  subcontractorParticipantId: z.uuid().nullable(),
};

export const subcontractListSchema = z.strictObject({
  items: z.array(
    z.strictObject({
      ...header,
      hasTerms: z.boolean(),
      openBackCharges: z.int().min(0),
    }),
  ),
  truncated: z.boolean(),
});
export type SubcontractList = z.infer<typeof subcontractListSchema>;

export const subcontractDetailSchema = z.strictObject({
  ...header,
  terms: z.array(subcontractTermsVersionSchema),
  backCharges: z.array(backChargeSummarySchema),
  backChargesTruncated: z.boolean(),
  canSetTerms: z.boolean(),
  canRaise: z.boolean(),
});
export type SubcontractDetail = z.infer<typeof subcontractDetailSchema>;
