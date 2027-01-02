import { defineRoute } from '@pm/contracts';
import { z } from 'zod';
import { BID_STATUSES } from '../../../platform/database/schema/index.js';
import { MAX_BOQ_ITEMS, MAX_CRITERIA } from '../package/package.contract.js';
import { BASE, common, problem, tags } from '../tendering.contract.js';

const MAX_LONG_TEXT = 2000;
const MAX_SHORT_TEXT = 200;
const MAX_QUALIFICATIONS = 50;
const MAX_DAYS = 3650;

const instant = z.iso.datetime();
const longText = z.string().trim().min(1).max(MAX_LONG_TEXT);
const shortText = z.string().trim().min(1).max(MAX_SHORT_TEXT);
/** Money in fils, as text, so no binary fraction touches it. */
const minorUnits = z.string().regex(/^\d{1,13}$/, 'a whole number of fils');

/** What the evaluators of the technical side read. It carries no price. */
export const technicalEnvelopeSchema = z.strictObject({
  methodStatement: longText.optional(),
  keyPeople: longText.optional(),
  durationDays: z.number().int().min(1).max(MAX_DAYS).optional(),
  passFail: z
    .array(z.strictObject({ criterionId: z.uuid(), meets: z.boolean() }))
    .max(MAX_CRITERIA)
    .default([]),
});
export type TechnicalEnvelope = z.infer<typeof technicalEnvelopeSchema>;

const line = z
  .strictObject({
    itemId: z.uuid(),
    unitRateMinor: minorUnits.optional(),
    /** Why a line carries no price. The opening records such a line as unpriced. */
    unpricedReason: shortText.optional(),
  })
  .refine((row) => (row.unitRateMinor === undefined) !== (row.unpricedReason === undefined), {
    error: 'a unit rate, or why there is none',
    path: ['unitRateMinor'],
  });

export const commercialEnvelopeSchema = z.strictObject({
  lines: z
    .array(line)
    .max(MAX_BOQ_ITEMS)
    .refine((rows) => new Set(rows.map((row) => row.itemId)).size === rows.length, {
      error: 'each line of the bill once',
    })
    .default([]),
  qualifications: z.array(shortText).max(MAX_QUALIFICATIONS).default([]),
  bidSecurity: z
    .strictObject({
      type: z.enum(['bond', 'cheque', 'cash']),
      issuer: shortText,
      reference: shortText,
      amountMinor: minorUnits,
      validUntil: z.iso.date(),
    })
    .optional(),
});
export type CommercialEnvelope = z.infer<typeof commercialEnvelopeSchema>;

export const bidContentSchema = z.strictObject({
  technical: technicalEnvelopeSchema,
  commercial: commercialEnvelopeSchema,
});
export type BidContent = z.infer<typeof bidContentSchema>;

const version = z.number().int().min(0);

/** `version` is the one the caller last read, 0 before the first save. */
export const saveBidDraftRequestSchema = bidContentSchema.extend({ version });
export type SaveBidDraftRequest = z.infer<typeof saveBidDraftRequestSchema>;

export const submitBidRequestSchema = z.strictObject({ version: version.min(1) });
export type SubmitBidRequest = z.infer<typeof submitBidRequestSchema>;

const bidState = z.object({
  ref: z.string().nullable(),
  status: z.enum(BID_STATUSES),
  submittedAt: instant.nullable(),
  /** The receipt of the submitted envelopes. Null unless the bid stands submitted. */
  receipt: z.string().nullable(),
});

export const savedBidSchema = bidState.extend({ version });
export type SavedBidResponse = z.infer<typeof savedBidSchema>;

export const ownBidSchema = z.object({
  bid: savedBidSchema.extend({
    /** The version that stands as the bid, which a newer draft does not replace. */
    submittedVersion: version.nullable(),
    technical: technicalEnvelopeSchema,
    commercial: commercialEnvelopeSchema,
    totalMinor: z.string(),
  }),
});
export type OwnBidResponse = z.infer<typeof ownBidSchema>;

export const withdrawnBidSchema = z.object({
  ref: z.string(),
  status: z.literal('withdrawn'),
  withdrawnAt: instant,
});
export type WithdrawnBidResponse = z.infer<typeof withdrawnBidSchema>;

const BID = `${BASE}/{tenderId}/bid`;
const administratorOnly = problem('Only your company’s administrator.');

export const getOwnBidRoute = defineRoute({
  operationId: 'getOwnBid',
  method: 'get',
  path: BID,
  summary: 'The company’s own bid, unsealed for its author',
  tags,
  responses: {
    200: { description: 'The newest version.', schema: ownBidSchema },
    ...common,
    403: administratorOnly,
    404: problem('No such tender, or no bid saved yet.'),
  },
});

export const saveBidDraftRoute = defineRoute({
  operationId: 'saveBidDraft',
  method: 'put',
  path: `${BID}/draft`,
  summary: 'Save the bid as a sealed draft',
  tags,
  responses: {
    200: { description: 'Saved.', schema: savedBidSchema },
    ...common,
    403: administratorOnly,
    409: problem('STALE_VERSION.'),
    422: problem('BID_DEADLINE_PASSED or REFERENCE_INVALID.'),
  },
});

export const submitBidRoute = defineRoute({
  operationId: 'submitBid',
  method: 'post',
  path: `${BID}/submit`,
  summary: 'Submit the saved version of the bid',
  tags,
  responses: {
    200: { description: 'Submitted, with the receipt.', schema: savedBidSchema },
    ...common,
    403: administratorOnly,
    409: problem('STALE_VERSION.'),
    422: problem(
      'BIDDER_NOT_ELIGIBLE, BID_DEADLINE_PASSED, BID_INCOMPLETE, BID_SECURITY_MISSING or MONEY_IN_TEXT.',
    ),
  },
});

export const withdrawBidRoute = defineRoute({
  operationId: 'withdrawBid',
  method: 'post',
  path: `${BID}/withdraw`,
  summary: 'Withdraw the submitted bid before the deadline',
  tags,
  responses: {
    200: { description: 'Withdrawn.', schema: withdrawnBidSchema },
    ...common,
    403: administratorOnly,
    409: problem('CONFLICT: nothing is submitted.'),
    422: problem('BID_DEADLINE_PASSED.'),
  },
});
