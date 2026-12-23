/**
 * Wire shapes of the payment claim tracker (`docs/design/payment-claim-tracker.md`). An amount
 * appears in the two amount shapes only; every other shape carries none, nor anything that could
 * tell one.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { typedTitle } from '../typed-text.js';
import {
  PAYMENT_CLAIM_ACTIONS,
  PAYMENT_CLAIM_HOLDERS,
  PAYMENT_CLAIM_STAGES,
  PAYMENT_CLAIM_STEP_KINDS,
} from './values.js';

export const PAYMENT_CLAIM_LIST_MAX = 200;
export const PAYMENT_CLAIM_NOTE_MAX = 500;
export const PAYMENT_CLAIM_NUMBER_MAX = 9999;

const note = moneyFreeText(typedTitle(PAYMENT_CLAIM_NOTE_MAX));

export const createPaymentClaimSchema = z
  .strictObject({
    contractId: z.uuid(),
    /** Left out, the next number of the contract. */
    claimNo: z.int().min(1).max(PAYMENT_CLAIM_NUMBER_MAX).optional(),
    periodFrom: z.iso.date(),
    periodTo: z.iso.date(),
  })
  .refine((claim) => claim.periodFrom <= claim.periodTo, {
    error: 'the period ends before it starts',
    path: ['periodTo'],
  });
export type CreatePaymentClaim = z.infer<typeof createPaymentClaimSchema>;

export const paymentClaimActionSchema = z.strictObject({
  action: z.enum(PAYMENT_CLAIM_ACTIONS),
  /** Why: needed to return, to query and to correct. */
  note: note.optional(),
  /** Needed to submit: the day payment is due. */
  dueOn: z.iso.date().optional(),
  /** Needed to record a payment. */
  paidOn: z.iso.date().optional(),
});
export type PaymentClaimActionInput = z.infer<typeof paymentClaimActionSchema>;

export const changePaymentClaimDueSchema = z.strictObject({ dueOn: z.iso.date(), note });
export type ChangePaymentClaimDue = z.infer<typeof changePaymentClaimDueSchema>;

export const paymentClaimAmountInputSchema = z.strictObject({
  currency: z.string().regex(/^[A-Z]{3}$/),
  amountMinor: z.int().min(0),
});
export type PaymentClaimAmountInput = z.infer<typeof paymentClaimAmountInputSchema>;

export const paymentClaimAmountSchema = paymentClaimAmountInputSchema.extend({
  rowVersion: z.int().min(1),
});
export type PaymentClaimAmount = z.infer<typeof paymentClaimAmountSchema>;

const company = z.strictObject({
  organisationId: z.uuid(),
  organisationName: z.string(),
  organisationNameAr: z.string().nullable(),
});

export const paymentClaimSchema = z.strictObject({
  id: z.uuid(),
  contractId: z.uuid(),
  contractReference: z.string(),
  claimNo: z.int(),
  contractor: company,
  periodFrom: z.iso.date(),
  periodTo: z.iso.date(),
  stage: z.enum(PAYMENT_CLAIM_STAGES),
  /** Who must act next, and the company that does; null once paid. */
  holder: company.extend({ role: z.enum(PAYMENT_CLAIM_HOLDERS) }).nullable(),
  dueOn: z.iso.date().nullable(),
  /** Calendar days past the due date in the UAE while not paid, otherwise 0. */
  daysLate: z.int().min(0),
  paidOn: z.iso.date().nullable(),
  rowVersion: z.int().min(1),
});
export type PaymentClaim = z.infer<typeof paymentClaimSchema>;

export const paymentClaimStepSchema = company.extend({
  seq: z.int().min(1),
  kind: z.enum(PAYMENT_CLAIM_STEP_KINDS),
  stageFrom: z.enum(PAYMENT_CLAIM_STAGES).nullable(),
  stageTo: z.enum(PAYMENT_CLAIM_STAGES),
  /** The person, told to their own company only; `null` for every other (RULINGS §32). */
  userName: z.string().nullable(),
  note: z.string().nullable(),
  dueOn: z.iso.date().nullable(),
  /** The step a correction took back. */
  correctsSeq: z.int().nullable(),
  at: z.iso.datetime(),
});
export type PaymentClaimStep = z.infer<typeof paymentClaimStepSchema>;

export const paymentClaimDetailSchema = paymentClaimSchema.extend({
  steps: z.array(paymentClaimStepSchema),
  /** What this person may do to it now. */
  actions: z.array(z.enum(PAYMENT_CLAIM_ACTIONS)),
});
export type PaymentClaimDetail = z.infer<typeof paymentClaimDetailSchema>;

export const paymentClaimListSchema = z.strictObject({
  items: z.array(paymentClaimSchema).max(PAYMENT_CLAIM_LIST_MAX),
  /** There are more claims than the list holds: the unpaid ones come first. */
  truncated: z.boolean(),
});
export type PaymentClaimList = z.infer<typeof paymentClaimListSchema>;
