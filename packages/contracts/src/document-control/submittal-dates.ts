/**
 * The dates of a submittal after it was sent (design `specified-against-submitted.md` §3): moving
 * the date to send it again, asking for more time, and the history of both dates. Moving the date of
 * a review is the engine's `redateWorkflowStepRoute`.
 */
import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const SUBMITTAL_DATE_KINDS = [
  'review_due_set',
  'resubmit_by_set',
  'extension_requested',
  'extension_granted',
  'extension_refused',
] as const;
export type SubmittalDateKind = (typeof SUBMITTAL_DATE_KINDS)[number];

/** What the caller may do about the date to send it again. */
export const SUBMITTAL_DATE_ACTIONS = [
  'requestExtension',
  'answerExtension',
  'setResubmitBy',
] as const;
export type SubmittalDateAction = (typeof SUBMITTAL_DATE_ACTIONS)[number];

export const DATE_REASON_MAX_LENGTH = 1000;
const reason = moneyFreeText(visibleTextSchema(DATE_REASON_MAX_LENGTH));
const date = z.iso.date();

export const submittalDateChangeSchema = z.discriminatedUnion('change', [
  /** The submitter asks for more time. */
  z.strictObject({ change: z.literal('requestExtension'), date, reason }),
  /** The reviewer answers the request that waits: the asked date, or no. */
  z.strictObject({ change: z.literal('grantExtension'), reason: reason.optional() }),
  z.strictObject({ change: z.literal('refuseExtension'), reason }),
  /** The reviewer gives more time without being asked. */
  z.strictObject({ change: z.literal('setResubmitBy'), date, reason }),
]);
export type SubmittalDateChange = z.infer<typeof submittalDateChangeSchema>;

const dateInForce = z.object({
  /** As first given: by the review's timer, or signed with the decision. */
  first: date.nullable(),
  current: date.nullable(),
});

export const submittalDatesSchema = z.object({
  /** `If-Match` of a change. */
  version: z.number().int().positive(),
  revisionNo: z.number().int(),
  review: dateInForce,
  resubmission: dateInForce,
  /** The date passed and nothing was sent again. No state changes by itself. */
  resubmissionOverdue: z.boolean(),
  pendingRequest: z.object({ date, reason: z.string(), at: z.iso.datetime() }).nullable(),
  /** Every change of the dates of every revision the caller may read, oldest first. */
  changes: z.array(
    z.object({
      revisionNo: z.number().int(),
      kind: z.enum(SUBMITTAL_DATE_KINDS),
      dateBefore: date,
      dateAfter: date,
      reason: z.string().nullable(),
      organisationId: z.uuid(),
      organisationName: z.string(),
      at: z.iso.datetime(),
    }),
  ),
  actions: z.array(z.enum(SUBMITTAL_DATE_ACTIONS)),
});
export type SubmittalDates = z.infer<typeof submittalDatesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const DATES = '/v1/projects/{projectId}/submittals/{submittalId}/dates';
const tags = ['submittals'];

export const getSubmittalDatesRoute = defineRoute({
  operationId: 'getSubmittalDates',
  method: 'get',
  path: DATES,
  summary: 'The dates of a submittal and how they came to be. The `ETag` is their version.',
  tags,
  responses: {
    200: { description: 'The dates', schema: submittalDatesSchema },
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
  },
});

export const changeSubmittalDatesRoute = defineRoute({
  operationId: 'changeSubmittalDates',
  method: 'post',
  path: DATES,
  summary:
    'Ask for, answer or give more time to send a submittal again. Needs `If-Match` of the dates and `Idempotency-Key`.',
  tags,
  responses: {
    200: { description: 'The dates after the change', schema: submittalDatesSchema },
    400: problem('Invalid request or missing key'),
    403: problem('Not allowed'),
    404: problem('Missing, or not shared with the caller’s company'),
    409: problem('Changed by someone else, or the same key is in progress'),
    422: problem('The date or the state refuses it, or the reason holds an amount'),
    428: problem('`If-Match` is missing'),
  },
});
