/** Wire shapes of the taking-over certificate (design sections 2.6 and 5). No amount (L-049). */
import { z } from 'zod';
import { typedLine } from '../typed-line.js';
import { CLOSEOUT_STATUSES, TOC_ISSUER_KINDS, TOC_STATUSES } from './values.js';

export const TOC_CONDITIONS_MAX = 2000;
export const TOC_LIST_MAX = 100;

const company = z.strictObject({
  organisationId: z.uuid(),
  name: z.string(),
  nameAr: z.string().nullable(),
});

/** What stays open and does not block the taking over: listed on the certificate. */
export const tocOutstandingItemSchema = z.strictObject({
  recordId: z.uuid(),
  ref: z.string(),
  status: z.enum(CLOSEOUT_STATUSES),
  owner: company,
});
export type TocOutstandingItem = z.infer<typeof tocOutstandingItemSchema>;

export const TOC_ACTIONS = ['edit', 'request', 'withdraw', 'record_completion'] as const;
export type TocAction = (typeof TOC_ACTIONS)[number];

export const tocSchema = z.strictObject({
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(TOC_STATUSES),
  /** Who certifies, fixed at the request from the contract. Null before it. */
  issuerKind: z.enum(TOC_ISSUER_KINDS).nullable(),
  issuer: company.nullable(),
  roundNo: z.int().min(0),
  requestedBy: company,
  requestedAt: z.iso.datetime().nullable(),
  completionDate: z.iso.date().nullable(),
  /** Set when the date of completion was changed after the recommendation. */
  completionCorrectedAt: z.iso.datetime().nullable(),
  conditions: z.string().nullable(),
  certifiedAt: z.iso.datetime().nullable(),
  certifiedBy: company.nullable(),
  rowVersion: z.int().min(1),
  actions: z.array(z.enum(TOC_ACTIONS)),
});
export type Toc = z.infer<typeof tocSchema>;

export const tocDetailSchema = tocSchema.extend({
  /** As it stands now, or as it stood when the certificate was signed. */
  outstanding: z.array(tocOutstandingItemSchema),
  /** The step the caller may decide now (`recordWorkflowDecision`); null for others. */
  step: z
    .strictObject({ stepId: z.uuid(), stepKey: z.string(), rowVersion: z.int().min(1) })
    .nullable(),
});
export type TocDetail = z.infer<typeof tocDetailSchema>;

export const tocListSchema = z.strictObject({
  data: z.array(tocSchema).max(TOC_LIST_MAX),
  /** Whether the caller may draft a certificate now. */
  mayCreate: z.boolean(),
});
export type TocList = z.infer<typeof tocListSchema>;

const conditions = typedLine(TOC_CONDITIONS_MAX);

export const createTocSchema = z.strictObject({ conditions: conditions.nullable().optional() });
export type CreateToc = z.infer<typeof createTocSchema>;

/** The requester edits the conditions; the consultant records the date of completion. */
export const updateTocSchema = z.union([
  z.strictObject({ conditions: conditions.nullable() }),
  z.strictObject({ completionDate: z.iso.date() }),
]);
export type UpdateToc = z.infer<typeof updateTocSchema>;
