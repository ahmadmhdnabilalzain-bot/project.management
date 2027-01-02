import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { typedLine } from '../typed-line.js';
import { typedTitle } from '../typed-text.js';

/**
 * Instructions, letters and memos (spec 02 §5.5; design `docs/design/correspondence.md`). One
 * company writes, one receives, confirms receipt and answers with a record of its own. No record
 * carries an amount of money. Files are the attachment routes with the record type
 * `correspondence`.
 */
export const CORRESPONDENCE_KINDS = [
  'engineer_instruction',
  'architect_instruction',
  'letter',
  'memo',
] as const;
export type CorrespondenceKind = (typeof CORRESPONDENCE_KINDS)[number];

export const INSTRUCTION_KINDS = [
  'engineer_instruction',
  'architect_instruction',
] as const satisfies readonly CorrespondenceKind[];

export const isInstruction = (kind: CorrespondenceKind): boolean =>
  (INSTRUCTION_KINDS as readonly string[]).includes(kind);

export const CORRESPONDENCE_STATES = [
  'draft',
  'sent',
  'acknowledged',
  'replied',
  'closed',
  'voided',
] as const;
export type CorrespondenceState = (typeof CORRESPONDENCE_STATES)[number];

export const CORRESPONDENCE_ACTIONS = [
  'edit',
  'send',
  'acknowledge',
  'stateEffect',
  'reply',
  'close',
  'void',
] as const;
export type CorrespondenceAction = (typeof CORRESPONDENCE_ACTIONS)[number];

/** Working days the recipient has to confirm receipt. */
export const ACKNOWLEDGEMENT_DAYS = 2;

export const MAX_CORRESPONDENCE_BODY_LENGTH = 10_000;
export const MAX_COPY_COMPANIES = 20;
export const DEFAULT_CORRESPONDENCE_LIST_LIMIT = 50;
export const MAX_CORRESPONDENCE_LIST_LIMIT = 200;

const lang = z.enum(['en', 'ar']);

const editableFields = {
  subject: moneyFreeText(typedTitle(200)),
  body: moneyFreeText(z.string().trim().min(1).max(MAX_CORRESPONDENCE_BODY_LENGTH)),
  lang,
  disciplineCode: z
    .string()
    .regex(/^[A-Z0-9]{1,10}$/)
    .nullable(),
  toOrganisationId: z.uuid(),
  copyToOrganisationIds: z.array(z.uuid()).max(MAX_COPY_COMPANIES),
  locationNodeId: z.uuid().nullable(),
  /** The record this one answers or follows. */
  repliesToId: z.uuid().nullable(),
  /** What the writer cites: a clause, a drawing, a number from outside the platform. */
  yourReference: moneyFreeText(typedLine(200)).nullable(),
  /** The day by which an answer is asked for; none when none is asked. */
  replyBy: z.iso.date().nullable(),
  contractualNotice: z.boolean(),
  noticeClause: moneyFreeText(typedLine(100)).nullable(),
};

export const createCorrespondenceRequestSchema = z.strictObject({
  kind: z.enum(CORRESPONDENCE_KINDS),
  subject: editableFields.subject,
  body: editableFields.body,
  lang,
  toOrganisationId: editableFields.toOrganisationId,
  disciplineCode: editableFields.disciplineCode.optional(),
  copyToOrganisationIds: editableFields.copyToOrganisationIds.optional(),
  locationNodeId: editableFields.locationNodeId.optional(),
  repliesToId: editableFields.repliesToId.optional(),
  yourReference: editableFields.yourReference.optional(),
  replyBy: editableFields.replyBy.optional(),
  contractualNotice: editableFields.contractualNotice.optional(),
  noticeClause: editableFields.noticeClause.optional(),
});
export type CreateCorrespondenceRequest = z.infer<typeof createCorrespondenceRequestSchema>;

/** The kind of a draft is fixed: it decides who may write it and which number it takes. */
export const updateCorrespondenceRequestSchema = z
  .strictObject(createCorrespondenceRequestSchema.omit({ kind: true }).partial().shape)
  .refine((body) => Object.keys(body).length > 0, { error: 'Send at least one field.' });
export type UpdateCorrespondenceRequest = z.infer<typeof updateCorrespondenceRequestSchema>;

/** Whether an instruction affects cost and time: yes or no, never how much. */
export const stateCorrespondenceEffectRequestSchema = z.strictObject({
  costEffect: z.boolean(),
  timeEffect: z.boolean(),
});
export type StateCorrespondenceEffectRequest = z.infer<
  typeof stateCorrespondenceEffectRequestSchema
>;

export const voidCorrespondenceRequestSchema = z.strictObject({
  reason: moneyFreeText(z.string().trim().min(1).max(500)),
});
export type VoidCorrespondenceRequest = z.infer<typeof voidCorrespondenceRequestSchema>;

const namedCompany = z.object({ organisationId: z.uuid(), name: z.string() });

export const correspondenceSchema = z.object({
  id: z.uuid(),
  kind: z.enum(CORRESPONDENCE_KINDS),
  /** Given when it is sent. */
  reference: z.string().nullable(),
  state: z.enum(CORRESPONDENCE_STATES),
  subject: z.string(),
  lang,
  disciplineCode: z.string().nullable(),
  locationNodeId: z.uuid().nullable(),
  fromOrganisationId: z.uuid(),
  fromOrganisationName: z.string(),
  toOrganisationId: z.uuid(),
  toOrganisationName: z.string(),
  copyTo: z.array(namedCompany),
  repliesToId: z.uuid().nullable(),
  yourReference: z.string().nullable(),
  replyBy: z.iso.date().nullable(),
  contractualNotice: z.boolean(),
  noticeClause: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
  /** The day in the UAE by which receipt is to be confirmed. */
  acknowledgeBy: z.iso.date().nullable(),
  /** Null until the recipient opens it, and for a company that only reads. */
  firstViewedAt: z.iso.datetime().nullable(),
  acknowledgedAt: z.iso.datetime().nullable(),
  acknowledgedByName: z.string().nullable(),
  acknowledgementLate: z.boolean(),
  replyLate: z.boolean(),
  /** Null until the recipient says, and for a company that only reads. */
  costEffect: z.boolean().nullable(),
  /** Null until the recipient says. */
  timeEffect: z.boolean().nullable(),
  closedAt: z.iso.datetime().nullable(),
  voidReason: z.string().nullable(),
  rowVersion: z.number().int(),
  actions: z.array(z.enum(CORRESPONDENCE_ACTIONS)),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CorrespondenceResponse = z.infer<typeof correspondenceSchema>;

const linkedSchema = z.object({
  id: z.uuid(),
  kind: z.enum(CORRESPONDENCE_KINDS),
  reference: z.string().nullable(),
  subject: z.string(),
  state: z.enum(CORRESPONDENCE_STATES),
  fromOrganisationName: z.string(),
});

export const correspondenceDetailSchema = correspondenceSchema.extend({
  /** Only here: the log carries no text, so a recipient reads it by opening the record. */
  body: z.string(),
  /** What this one answers; null when none, or when the caller's company does not hold it. */
  repliesTo: linkedSchema.nullable(),
  /** What answers this one, oldest first, as far as the caller's company holds it. */
  replies: z.array(linkedSchema),
});
export type CorrespondenceDetail = z.infer<typeof correspondenceDetailSchema>;

export const correspondenceListSchema = z.object({
  data: z.array(correspondenceSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type CorrespondenceListResponse = z.infer<typeof correspondenceListSchema>;

export const listCorrespondenceQuerySchema = z.strictObject({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_CORRESPONDENCE_LIST_LIMIT)
    .default(DEFAULT_CORRESPONDENCE_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  'filter[kind]': z
    .string()
    .max(200)
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(CORRESPONDENCE_KINDS)).min(1).max(CORRESPONDENCE_KINDS.length))
    .optional(),
  'filter[state]': z
    .string()
    .max(200)
    .transform((value) => value.split(','))
    .pipe(z.array(z.enum(CORRESPONDENCE_STATES)).min(1).max(CORRESPONDENCE_STATES.length))
    .optional(),
  /** Receipt or answer is past its day. */
  'filter[late]': z.literal('true').optional(),
  /** What waits for the caller's company: to confirm, to answer or to close. */
  'filter[waitingOn]': z.literal('me').optional(),
  /** Instructions the recipient marked as affecting cost (the caller's own or to it) or time. */
  'filter[effect]': z.enum(['cost', 'time']).optional(),
});
export type ListCorrespondenceQuery = z.infer<typeof listCorrespondenceQuerySchema>;

/** The companies a record of the caller's company can be written to, and what it may write. */
export const correspondencePartiesSchema = z.object({
  /** Companies with somebody who may confirm receipt. */
  companies: z.array(namedCompany.extend({ mayBeInstructed: z.boolean() })),
  kinds: z.array(z.enum(CORRESPONDENCE_KINDS)),
});
export type CorrespondenceParties = z.infer<typeof correspondencePartiesSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const COLLECTION = '/v1/projects/{projectId}/correspondence';
const ITEM = `${COLLECTION}/{correspondenceId}`;
const tags = ['correspondence'];
const forbidden = problem('Not allowed');
const hidden = problem('Missing, or not shared with the caller’s company');

export const createCorrespondenceRoute = defineRoute({
  operationId: 'createCorrespondence',
  method: 'post',
  path: COLLECTION,
  summary: 'Create a draft instruction, letter or memo. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: correspondenceDetailSchema },
    400: problem('Invalid request or missing key'),
    403: forbidden,
    422: problem('A reference is not valid, or the text holds an amount'),
  },
});

export const listCorrespondenceRoute = defineRoute({
  operationId: 'listCorrespondence',
  method: 'get',
  path: COLLECTION,
  summary: 'The log: what the caller’s company holds, newest first.',
  tags,
  responses: {
    200: { description: 'A page', schema: correspondenceListSchema },
    400: problem('Invalid query or cursor'),
    403: forbidden,
  },
});

export const listCorrespondencePartiesRoute = defineRoute({
  operationId: 'listCorrespondenceParties',
  method: 'get',
  path: '/v1/projects/{projectId}/correspondence-parties',
  summary: 'The companies the caller can write to, and the kinds its company writes.',
  tags,
  responses: {
    200: { description: 'The companies', schema: correspondencePartiesSchema },
    403: forbidden,
  },
});

export const getCorrespondenceRoute = defineRoute({
  operationId: 'getCorrespondence',
  method: 'get',
  path: ITEM,
  summary: 'One record with its thread. The `ETag` is its row version.',
  tags,
  responses: {
    200: { description: 'The record', schema: correspondenceDetailSchema },
    403: forbidden,
    404: hidden,
  },
});

export const updateCorrespondenceRoute = defineRoute({
  operationId: 'updateCorrespondence',
  method: 'patch',
  path: ITEM,
  summary: 'Change a draft. Needs `If-Match`.',
  tags,
  responses: {
    200: { description: 'The draft', schema: correspondenceDetailSchema },
    403: forbidden,
    404: hidden,
    409: problem('Changed since it was read'),
    422: problem('Not a draft, a reference is not valid, or the text holds an amount'),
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
      200: { description: 'The record', schema: correspondenceDetailSchema },
      403: forbidden,
      404: hidden,
      409: problem('Changed since it was read'),
      422: problem('Not in a state for this, or the text holds an amount'),
    },
  });

export const sendCorrespondenceRoute = command(
  'sendCorrespondence',
  'send',
  'Send it: number, date, access.',
);
export const acknowledgeCorrespondenceRoute = command(
  'acknowledgeCorrespondence',
  'acknowledge',
  'Confirm receipt.',
);
export const stateCorrespondenceEffectRoute = command(
  'stateCorrespondenceEffect',
  'state-effect',
  'Say whether an instruction affects cost and time, once.',
);
export const closeCorrespondenceRoute = command(
  'closeCorrespondence',
  'close',
  'Close it: nothing more is awaited.',
);
export const voidCorrespondenceRoute = command(
  'voidCorrespondence',
  'void',
  'Withdraw it before its receipt is confirmed.',
);

export const removeCorrespondenceFileRoute = defineRoute({
  operationId: 'removeCorrespondenceFile',
  method: 'delete',
  path: `${ITEM}/files/{attachmentId}`,
  summary: 'Take a file off a draft, for good.',
  tags,
  responses: {
    204: { description: 'Removed', schema: z.never() },
    403: forbidden,
    404: hidden,
    422: problem('Not a draft'),
  },
});
