import { z } from 'zod';
import { visibleTextSchema } from '../visible-text.js';

/**
 * Penalties an authority imposes after a visit (design `authority-approvals-and-inspections.md`
 * §2.6.4, L-061). The fact is site status that every member reads. The amount is a separate record
 * with its own route, which answers only the parties it is granted to.
 */
export const AUTHORITY_PENALTY_KINDS = [
  'violation_notice',
  'fine',
  'suspension',
  'stop_work',
  'permit_block',
  'registry_action',
  'other',
] as const;
export const AUTHORITY_PENALTY_STATUSES = [
  'notified',
  'under_appeal',
  'resolved',
  'rescinded',
] as const;

const text = (max: number) => visibleTextSchema(max);
const day = z.iso.date();

export const authorityPenaltyCreateSchema = z
  .strictObject({
    kind: z.enum(AUTHORITY_PENALTY_KINDS),
    issuedOn: day,
    /** The company the authority addressed. */
    issuedToOrgId: z.uuid(),
    /** The party responsible, which may be a subcontractor without a login. */
    responsibleOrgId: z.uuid(),
    cause: text(2000),
    legalBasisText: text(500).optional(),
    effectFrom: day.optional(),
    effectTo: day.optional(),
    noticeAttachmentId: z.uuid(),
  })
  .refine((p) => p.effectTo === undefined || p.effectFrom !== undefined, {
    error: 'an end needs a start',
    path: ['effectFrom'],
  })
  .refine((p) => p.effectTo === undefined || (p.effectFrom ?? '') <= p.effectTo, {
    error: 'the period ends before it starts',
    path: ['effectTo'],
  });
export type AuthorityPenaltyCreate = z.infer<typeof authorityPenaltyCreateSchema>;

export const authorityPenaltyStatusChangeSchema = z.strictObject({
  status: z.enum(['under_appeal', 'resolved', 'rescinded']),
  reason: text(1000),
});
export type AuthorityPenaltyStatusChange = z.infer<typeof authorityPenaltyStatusChangeSchema>;

export const authorityPenaltySchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  inspectionId: z.uuid(),
  authorityKey: z.string(),
  kind: z.enum(AUTHORITY_PENALTY_KINDS),
  status: z.enum(AUTHORITY_PENALTY_STATUSES),
  statusReason: z.string().nullable(),
  issuedOn: day,
  issuedToOrgId: z.uuid(),
  responsibleOrgId: z.uuid(),
  cause: z.string(),
  legalBasisText: z.string().nullable(),
  effectFrom: day.nullable(),
  effectTo: day.nullable(),
  noticeAttachmentId: z.uuid(),
  /** True once an amount is on record. It says nothing about how much. */
  amountRecorded: z.boolean(),
  rowVersion: z.int(),
  may: z.strictObject({
    changeStatus: z.boolean(),
    recordAmount: z.boolean(),
    /** An amount is on record and the database shows it to this reader. */
    readAmount: z.boolean(),
  }),
});
export type AuthorityPenalty = z.infer<typeof authorityPenaltySchema>;

export const authorityPenaltyListSchema = z.strictObject({
  items: z.array(authorityPenaltySchema),
  mayCreate: z.boolean(),
});
export type AuthorityPenaltyList = z.infer<typeof authorityPenaltyListSchema>;

export const authorityPenaltyAmountInputSchema = z.strictObject({
  /** In fils, typed from the notice or the receipt and never computed. */
  amountMinor: z.int().min(1),
  currency: z.literal('AED'),
  receiptNo: text(100).optional(),
  paidOn: day.optional(),
});
export type AuthorityPenaltyAmountInput = z.infer<typeof authorityPenaltyAmountInputSchema>;

export const authorityPenaltyAmountSchema = z.strictObject({
  penaltyId: z.uuid(),
  amountMinor: z.int(),
  currency: z.literal('AED'),
  receiptNo: z.string().nullable(),
  paidOn: day.nullable(),
  /** The penalty's version, to send back as `If-Match` when the amount is corrected. */
  rowVersion: z.int(),
});
export type AuthorityPenaltyAmount = z.infer<typeof authorityPenaltyAmountSchema>;
