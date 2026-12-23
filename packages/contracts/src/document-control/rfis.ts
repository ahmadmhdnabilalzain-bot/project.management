import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import { typedTitle } from '../typed-text.js';

/**
 * Requests for information (design 02 §2.6, §3.6; U-45). One company asks, one answers; the answer
 * clock runs on the project's working calendar and stops while a clarification is awaited. A
 * request never carries an amount of money. Files are the attachment routes with the record type
 * `rfi`.
 */
export const RFI_STATES = [
  'draft',
  'open',
  'clarification_requested',
  'answered',
  'closed',
  'voided',
] as const;
export type RfiState = (typeof RFI_STATES)[number];

export const RFI_ACTIONS = [
  'edit',
  'issue',
  'requestClarification',
  'reply',
  'answer',
  'close',
  'void',
  'reopen',
  'redirect',
] as const;
export type RfiAction = (typeof RFI_ACTIONS)[number];

/** A rejection says why an answer was sent back. */
export const RFI_ENTRY_KINDS = ['clarification', 'reply', 'answer', 'rejection'] as const;
export type RfiEntryKind = (typeof RFI_ENTRY_KINDS)[number];

/** The days the other company has to answer (BP-4.2.4). Who asks may shorten them (R-29). */
export const RFI_ANSWER_DAYS = 7;

export const MAX_RFI_TEXT_LENGTH = 4000;
export const DEFAULT_RFI_LIST_LIMIT = 50;
export const MAX_RFI_LIST_LIMIT = 200;

const text = () => moneyFreeText(z.string().trim().min(1).max(MAX_RFI_TEXT_LENGTH));
const lang = z.enum(['en', 'ar']);

const editableFields = {
  subject: moneyFreeText(typedTitle(200)),
  question: text(),
  lang,
  disciplineCode: z.string().regex(/^[A-Z0-9]{1,10}$/),
  addressedOrganisationId: z.uuid(),
  locationNodeId: z.uuid().nullable(),
  /** A record-only subcontractor the question is raised for (L-061). */
  subcontractorOrganisationId: z.uuid().nullable(),
  /** Where the question arises, and on which drawing or specification section. */
  place: typedLine(200).nullable(),
  drawingRef: typedLine(100).nullable(),
  specSection: typedLine(60).nullable(),
  answerDays: z.number().int().min(1).max(RFI_ANSWER_DAYS),
  criticalPath: z.boolean(),
  blockedDescription: moneyFreeText(z.string().trim().min(1).max(500)).nullable(),
  blockedFrom: z.iso.date().nullable(),
};

export const createRfiRequestSchema = z.strictObject({
  subject: editableFields.subject,
  question: editableFields.question,
  lang,
  disciplineCode: editableFields.disciplineCode,
  addressedOrganisationId: editableFields.addressedOrganisationId,
  locationNodeId: editableFields.locationNodeId.optional(),
  subcontractorOrganisationId: editableFields.subcontractorOrganisationId.optional(),
  place: editableFields.place.optional(),
  drawingRef: editableFields.drawingRef.optional(),
  specSection: editableFields.specSection.optional(),
  answerDays: editableFields.answerDays.optional(),
  criticalPath: editableFields.criticalPath.optional(),
  blockedDescription: editableFields.blockedDescription.optional(),
  blockedFrom: editableFields.blockedFrom.optional(),
});
export type CreateRfiRequest = z.infer<typeof createRfiRequestSchema>;

export const updateRfiRequestSchema = z
  .strictObject(createRfiRequestSchema.partial().shape)
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateRfiRequest = z.infer<typeof updateRfiRequestSchema>;

/** Sending and closing take no input: `If-Match` names what was read. */
export const rfiCommandRequestSchema = z.strictObject({});

export const rfiTextRequestSchema = z.strictObject({ body: text(), lang });
export type RfiTextRequest = z.infer<typeof rfiTextRequestSchema>;

export const answerRfiRequestSchema = rfiTextRequestSchema.extend({
  costImpact: z.boolean().default(false),
  timeImpact: z.boolean().default(false),
});
export type AnswerRfiRequest = z.infer<typeof answerRfiRequestSchema>;

export const voidRfiRequestSchema = z.strictObject({
  reason: moneyFreeText(z.string().trim().min(1).max(500)),
});
export type VoidRfiRequest = z.infer<typeof voidRfiRequestSchema>;

/** The company to send an abandoned request to instead. */
export const redirectRfiRequestSchema = z.strictObject({ addressedOrganisationId: z.uuid() });
export type RedirectRfiRequest = z.infer<typeof redirectRfiRequestSchema>;

export const rfiSchema = z.object({
  id: z.uuid(),
  /** Given when the request is sent. */
  reference: z.string().nullable(),
  state: z.enum(RFI_STATES),
  subject: z.string(),
  question: z.string(),
  lang,
  disciplineCode: z.string(),
  locationNodeId: z.uuid().nullable(),
  ownerOrganisationId: z.uuid(),
  addressedOrganisationId: z.uuid(),
  subcontractorOrganisationId: z.uuid().nullable(),
  ownerOrganisationName: z.string(),
  addressedOrganisationName: z.string(),
  subcontractorOrganisationName: z.string().nullable(),
  place: z.string().nullable(),
  drawingRef: z.string().nullable(),
  specSection: z.string().nullable(),
  answerDays: z.number().int(),
  /** The day in the UAE by which the answer is due; null until it is sent. */
  dueDate: z.iso.date().nullable(),
  /** Open and past its due date. A request awaiting a clarification is never overdue. */
  overdue: z.boolean(),
  /** The company asked left the project before it answered: send the request to another. */
  toBeSentAgain: z.boolean(),
  /** The calendar days the clock stood still for clarifications. */
  pausedDays: z.number().int(),
  criticalPath: z.boolean(),
  blockedDescription: z.string().nullable(),
  blockedFrom: z.iso.date().nullable(),
  /** Null until answered, and for a company that only reads the request. */
  costImpact: z.boolean().nullable(),
  timeImpact: z.boolean().nullable(),
  sentAt: z.iso.datetime().nullable(),
  answeredAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  voidReason: z.string().nullable(),
  rowVersion: z.number().int(),
  actions: z.array(z.enum(RFI_ACTIONS)),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type RfiResponse = z.infer<typeof rfiSchema>;

export const rfiDetailSchema = rfiSchema.extend({
  /** What was asked back, replied and answered, oldest first. */
  /**
   * Where the files of the answer being prepared hang; null for everyone but the company asked,
   * and until it has opened the place.
   */
  answerFilesRecordId: z.uuid().nullable(),
  entries: z.array(
    z.object({
      id: z.uuid(),
      kind: z.enum(RFI_ENTRY_KINDS),
      body: z.string(),
      lang,
      organisationId: z.uuid(),
      /** The company that wrote it, which may no longer be the one asked. */
      organisationName: z.string(),
      /** What an answer said about cost and time; null on every other entry. */
      costImpact: z.boolean().nullable(),
      timeImpact: z.boolean().nullable(),
      createdAt: z.iso.datetime(),
      /** The record its files hang on, of type `rfi_answer`; null when it has none. */
      filesRecordId: z.uuid().nullable(),
    }),
  ),
});
export type RfiDetail = z.infer<typeof rfiDetailSchema>;

export const rfiListSchema = z.object({
  data: z.array(rfiSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type RfiListResponse = z.infer<typeof rfiListSchema>;

/** Where the files of the answer being prepared are attached, as record type `rfi_answer`. */
export const rfiAnswerFilesSchema = z.object({ id: z.uuid() });
export type RfiAnswerFiles = z.infer<typeof rfiAnswerFilesSchema>;

export const listRfisQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_RFI_LIST_LIMIT).default(DEFAULT_RFI_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  'filter[state]': z
    .string()
    .max(200)
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(RFI_STATES)).min(1).max(RFI_STATES.length))
    .optional(),
  'filter[overdue]': z.literal('true').optional(),
  /** What waits for the caller's company: to answer, or to reply or close. */
  'filter[waitingOn]': z.literal('me').optional(),
});
export type ListRfisQuery = z.infer<typeof listRfisQuerySchema>;

const partySchema = z.object({ organisationId: z.uuid(), name: z.string() });

/** The companies a request of the caller's can name. */
export const rfiPartiesSchema = z.object({
  /** Companies with somebody who may answer a request. */
  addressees: z.array(partySchema),
  /** Companies on record only, for whom the caller may ask (L-061). */
  subcontractors: z.array(partySchema),
});
export type RfiParties = z.infer<typeof rfiPartiesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const COLLECTION = '/v1/projects/{projectId}/rfis';
const ITEM = `${COLLECTION}/{rfiId}`;
const tags = ['rfis'];
const forbidden = problem('Not allowed');
const hidden = problem('Missing, or not shared with the caller’s company');

export const createRfiRoute = defineRoute({
  operationId: 'createRfi',
  method: 'post',
  path: COLLECTION,
  summary: 'Create a draft request for information. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: rfiDetailSchema },
    400: problem('Invalid request or missing key'),
    403: forbidden,
    422: problem('A reference is not valid, or the text holds an amount'),
  },
});

export const listRfisRoute = defineRoute({
  operationId: 'listRfis',
  method: 'get',
  path: COLLECTION,
  summary: 'The request log: what the caller’s company holds, newest first.',
  tags,
  responses: {
    200: { description: 'A page', schema: rfiListSchema },
    400: problem('Invalid query or cursor'),
    403: forbidden,
  },
});

export const listRfiPartiesRoute = defineRoute({
  operationId: 'listRfiParties',
  method: 'get',
  path: '/v1/projects/{projectId}/rfi-parties',
  summary: 'The companies a request can be addressed to, and asked for.',
  tags,
  responses: {
    200: { description: 'The companies', schema: rfiPartiesSchema },
    403: forbidden,
  },
});

export const getRfiRoute = defineRoute({
  operationId: 'getRfi',
  method: 'get',
  path: ITEM,
  summary: 'One request with its answers. The `ETag` is its row version.',
  tags,
  responses: {
    200: { description: 'The request', schema: rfiDetailSchema },
    403: forbidden,
    404: hidden,
  },
});

export const updateRfiRoute = defineRoute({
  operationId: 'updateRfi',
  method: 'patch',
  path: ITEM,
  summary: 'Change a draft. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'The draft', schema: rfiDetailSchema },
    403: forbidden,
    404: hidden,
    409: problem('Changed since it was read'),
    422: problem('Not a draft, a reference is not valid, or the text holds an amount'),
  },
});

export const openRfiAnswerFilesRoute = defineRoute({
  operationId: 'openRfiAnswerFiles',
  method: 'put',
  path: `${ITEM}/answer-files`,
  summary: 'The place for the files of the next answer, private until it is sent.',
  tags,
  responses: {
    200: { description: 'The place', schema: rfiAnswerFilesSchema },
    403: forbidden,
    404: hidden,
    422: problem('No answer is awaited'),
  },
});

export const removeRfiAnswerFileRoute = defineRoute({
  operationId: 'removeRfiAnswerFile',
  method: 'delete',
  path: `${ITEM}/answer-files/{attachmentId}`,
  summary: 'Take a file off the answer being prepared, for good.',
  tags,
  responses: {
    204: { description: 'Removed', schema: z.never() },
    403: forbidden,
    404: hidden,
    422: problem('No answer is awaited'),
  },
});

const command = (operationId: string, verb: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ITEM}/${verb}`,
    summary: `${summary} Needs \`If-Match\` and \`Idempotency-Key\`.`,
    tags,
    responses: {
      200: { description: 'The request', schema: rfiDetailSchema },
      403: forbidden,
      404: hidden,
      409: problem('Changed since it was read'),
      422: problem('Not in a state for this, or the text holds an amount'),
    },
  });

export const issueRfiRoute = command('issueRfi', 'issue', 'Send it: number, due date, access.');
export const requestRfiClarificationRoute = command(
  'requestRfiClarification',
  'request-clarification',
  'Ask back once; the clock stops.',
);
export const replyRfiRoute = command('replyRfi', 'reply', 'Reply; the clock runs on.');
export const answerRfiRoute = command('answerRfi', 'answer', 'Record the answer.');
export const closeRfiRoute = command('closeRfi', 'close', 'Accept the answer and close.');
export const voidRfiRoute = command('voidRfi', 'void', 'Withdraw an unanswered request.');
export const redirectRfiRoute = command(
  'redirectRfi',
  'redirect',
  'Send it to another company, when the one asked has left the project.',
);
export const reopenRfiRoute = command(
  'reopenRfi',
  'reopen',
  'Send an answer back with the reason: a new round with a new due date.',
);
