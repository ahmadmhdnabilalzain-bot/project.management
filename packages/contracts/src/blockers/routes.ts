import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import {
  BLOCKER_ACTIONS,
  BLOCKER_CAUSE_CLASSES,
  BLOCKER_HISTORY_KINDS,
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_SOURCE_TYPES,
  BLOCKER_STATUSES,
  type BlockerSourceType,
} from './constants.js';

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 4000;

const SOURCE_TYPES = Object.keys(BLOCKER_SOURCE_TYPES) as [
  BlockerSourceType,
  ...BlockerSourceType[],
];

/** The same shape as the CHECK constraint `blockers_discipline_valid`. */
const disciplineCode = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);

const title = z.string().trim().min(1).max(MAX_TITLE);

export const sourceSchema = z
  .strictObject({
    kind: z.enum(BLOCKER_SOURCE_KINDS),
    /** An allow-list: no contract record type is ever accepted (leader ruling R7). */
    refType: z.enum(SOURCE_TYPES).optional(),
    refId: z.uuid().optional(),
  })
  .refine((source) => (source.refType === undefined) === (source.refId === undefined), {
    error: 'refType and refId go together',
    path: ['refId'],
  });

export const raiseBlockerRequestSchema = z
  .strictObject({
    /** Required: repeating a request returns the blocker it made (the register's replay safety). */
    clientId: z.uuid(),
    blockedOrgId: z.uuid(),
    blockingOrgId: z.uuid().optional(),
    tradeId: z.uuid().optional(),
    reasonCategory: z.enum(BLOCKER_REASON_CATEGORIES),
    titleEn: title.optional(),
    titleAr: title.optional(),
    description: z.string().trim().min(1).max(MAX_DESCRIPTION).optional(),
    lang: z.enum(['en', 'ar']).optional(),
    locationId: z.uuid().optional(),
    wbsNodeId: z.uuid().optional(),
    discipline: disciplineCode.optional(),
    neededBy: z.iso.date(),
    impactLevel: z.enum(BLOCKER_IMPACT_LEVELS),
    crewIdleCount: z.number().int().min(0).max(100_000).optional(),
    estimatedDelayDays: z.number().min(0).max(999.9).multipleOf(0.1).optional(),
    hasCost: z.boolean().optional(),
    source: sourceSchema,
  })
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'a title in English or Arabic is required',
    path: ['titleEn'],
  })
  .refine((body) => body.locationId !== undefined || body.wbsNodeId !== undefined, {
    error: 'a location or an activity is required',
    path: ['locationId'],
  })
  .refine(
    (body) =>
      body.blockingOrgId !== undefined ||
      body.tradeId !== undefined ||
      body.wbsNodeId !== undefined,
    {
      error: 'name the company, or a trade or activity to find it by',
      path: ['blockingOrgId'],
    },
  )
  .refine((body) => body.blockedOrgId !== body.blockingOrgId, {
    error: 'an organisation cannot block itself',
    path: ['blockingOrgId'],
  });
export type RaiseBlockerRequest = z.infer<typeof raiseBlockerRequestSchema>;

export const idParamSchema = z.uuid();

/**
 * Changes what an open blocker says. Only the fields sent change; `null` clears one. A title in
 * one language and a place or activity must remain.
 */
export const editBlockerRequestSchema = z
  .strictObject({
    titleEn: title.nullable(),
    titleAr: title.nullable(),
    description: z.string().trim().min(1).max(MAX_DESCRIPTION).nullable(),
    lang: z.enum(['en', 'ar']).nullable(),
    impactLevel: z.enum(BLOCKER_IMPACT_LEVELS),
    locationId: z.uuid().nullable(),
    crewIdleCount: z.number().int().min(0).max(100_000).nullable(),
    estimatedDelayDays: z.number().min(0).max(999.9).multipleOf(0.1).nullable(),
  })
  .partial()
  .refine((patch) => Object.keys(patch).length > 0, 'at least one field is required');
export type EditBlockerRequest = z.infer<typeof editBlockerRequestSchema>;

const note = z.string().trim().min(1).max(MAX_DESCRIPTION);
const noted = { note: note.optional(), lang: z.enum(['en', 'ar']).optional() };

export const acknowledgeRequestSchema = z.strictObject({
  ...noted,
  expectedClearDate: z.iso.date().optional(),
});
export const stepRequestSchema = z.strictObject(noted);
export const reopenRequestSchema = z.strictObject({ ...noted, note });
export const redateRequestSchema = z.strictObject({ ...noted, expectedClearDate: z.iso.date() });
const reasoned = { reason: note, lang: noted.lang };
export const cancelRequestSchema = z.strictObject(reasoned);
export const reassignRequestSchema = z.strictObject({ ...reasoned, blockingOrgId: z.uuid() });
export type AcknowledgeRequest = z.infer<typeof acknowledgeRequestSchema>;
export type StepRequest = z.infer<typeof stepRequestSchema>;
export type RedateRequest = z.infer<typeof redateRequestSchema>;
export type CancelRequest = z.infer<typeof cancelRequestSchema>;
export type ReassignRequest = z.infer<typeof reassignRequestSchema>;
/** What any step route takes. */
export type StepBody = AcknowledgeRequest | RedateRequest | CancelRequest | ReassignRequest;

export const listBlockersQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  role: z.enum(['blocked', 'blocking', 'all']).optional(),
  status: z.enum(BLOCKER_STATUSES).optional(),
  blockingOrgId: z.uuid().optional(),
  blockedOrgId: z.uuid().optional(),
  /** The place and everything under it. */
  locationId: z.uuid().optional(),
  discipline: disciplineCode.optional(),
  wbsNodeId: z.uuid().optional(),
  neededBefore: z.iso.date().optional(),
  sourceKind: z.enum(BLOCKER_SOURCE_KINDS).optional(),
  causeClass: z.enum(BLOCKER_CAUSE_CLASSES).exclude(['neutral']).optional(),
  late: z.stringbool().optional(),
});
export type ListBlockersQuery = z.infer<typeof listBlockersQuerySchema>;

export const blockerSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  ref: z.string(),
  ownerOrgId: z.uuid(),
  blockedOrgId: z.uuid(),
  blockingOrgId: z.uuid(),
  proxyOrgId: z.uuid().nullable(),
  reasonCategory: z.enum(BLOCKER_REASON_CATEGORIES),
  causeClass: z.enum(BLOCKER_CAUSE_CLASSES),
  causeAuthorityKind: z.string().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  description: z.string().nullable(),
  lang: z.string().nullable(),
  locationId: z.uuid().nullable(),
  wbsNodeId: z.uuid().nullable(),
  discipline: z.string().nullable(),
  impactLevel: z.enum(BLOCKER_IMPACT_LEVELS),
  crewIdleCount: z.number().int().nullable(),
  estimatedDelayDays: z.number().nullable(),
  neededBy: z.iso.date(),
  expectedClearDate: z.iso.date().nullable(),
  status: z.enum(BLOCKER_STATUSES),
  acknowledgedAt: z.iso.datetime().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  escalationLevel: z.number().int(),
  hasCost: z.boolean(),
  sourceKind: z.enum(BLOCKER_SOURCE_KINDS),
  sourceRefType: z.enum(SOURCE_TYPES).nullable(),
  sourceRefId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  rowVersion: z.number().int(),
});
export type BlockerResponse = z.infer<typeof blockerSchema>;

/** One row of the life of a blocker. A company is named, never a person. */
export const blockerHistoryEntrySchema = z.object({
  kind: z.enum(BLOCKER_HISTORY_KINDS),
  at: z.iso.datetime(),
  /** The company of whoever wrote the row; `null` when that cannot be told for certain. */
  byOrgId: z.uuid().nullable(),
  note: z.string().nullable(),
  lang: z.string().nullable(),
  clearDateBefore: z.iso.date().nullable(),
  clearDateAfter: z.iso.date().nullable(),
  blockingOrgBefore: z.uuid().nullable(),
  blockingOrgAfter: z.uuid().nullable(),
});
export type BlockerHistoryEntry = z.infer<typeof blockerHistoryEntrySchema>;

const companyName = {
  organisationId: z.uuid(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
};

export const blockerDetailSchema = blockerSchema.extend({
  /** Who added each file, by the attachment's id; `null` when that cannot be told for certain. */
  files: z.array(z.object({ attachmentId: z.uuid(), byOrgId: z.uuid().nullable() })),
  /** The names of every company this answer refers to. */
  companies: z.array(z.object(companyName)),
  /** Oldest first. */
  history: z.array(blockerHistoryEntrySchema),
  /** What this caller may do on the blocker as it now stands. The server decides again. */
  actions: z.array(z.enum(BLOCKER_ACTIONS)),
});
export type BlockerDetail = z.infer<typeof blockerDetailSchema>;

const nodeName = {
  id: z.uuid(),
  code: z.string(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
};

/** The names behind the ids of the register, and what a raise can choose from. */
export const blockerDirectorySchema = z.object({
  me: z.object({
    /** Sees every blocker, raises for other companies and may hand one over. */
    oversees: z.boolean(),
    canRaise: z.boolean(),
  }),
  /** Those the caller may name, and those on blockers it sees. */
  companies: z.array(
    z.object({
      ...companyName,
      /** The caller may name it on a blocker today. */
      canBeNamed: z.boolean(),
    }),
  ),
  locations: z.array(
    z.object({
      ...nodeName,
      parentId: z.uuid().nullable(),
      /** The caller may raise a blocker at this place. */
      canRaise: z.boolean(),
    }),
  ),
  activities: z.array(z.object(nodeName)),
  /** The discipline codes of the blockers the caller can see. */
  disciplines: z.array(z.string()),
  /** The project holds more places or activities than are listed here. */
  truncated: z.boolean(),
});
export type BlockerDirectory = z.infer<typeof blockerDirectorySchema>;

export const blockerListSchema = z.object({
  items: z.array(blockerSchema),
  nextCursor: z.string().nullable(),
});
export type BlockerListResponse = z.infer<typeof blockerListSchema>;

export const raisedBlockerSchema = z.object({
  blockerId: z.uuid(),
  ref: z.string(),
  created: z.boolean(),
  routing: z.object({ source: z.literal('matrix'), rowId: z.uuid() }).optional(),
});

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const common = {
  401: problem('Not signed in.'),
  403: problem('Not permitted.'),
  404: problem('Not found, or not visible to the caller.'),
};

export const listBlockersRoute = defineRoute({
  operationId: 'listBlockers',
  method: 'get',
  path: '/v1/projects/{projectId}/blockers',
  summary: 'The blockers the caller may see',
  tags: ['blockers'],
  responses: { 200: { description: 'A page.', schema: blockerListSchema }, ...common },
});

export const getBlockerRoute = defineRoute({
  operationId: 'getBlocker',
  method: 'get',
  path: '/v1/projects/{projectId}/blockers/{blockerId}',
  summary: 'One blocker',
  tags: ['blockers'],
  responses: { 200: { description: 'The blocker.', schema: blockerDetailSchema }, ...common },
});

export const editBlockerRoute = defineRoute({
  operationId: 'editBlocker',
  method: 'patch',
  path: '/v1/projects/{projectId}/blockers/{blockerId}',
  summary: 'Change the words, the impact or the place of an open blocker',
  tags: ['blockers'],
  responses: {
    200: { description: 'The blocker.', schema: blockerSchema },
    409: problem('STALE_VERSION: If-Match is no longer current.'),
    422: problem('BLOCKER_NOT_OPEN, MONEY_IN_TEXT, REFERENCE_INVALID or STAGE_GATE_CLOSED.'),
    428: problem('PRECONDITION_REQUIRED: no If-Match header.'),
    ...common,
  },
});

export const getBlockerDirectoryRoute = defineRoute({
  operationId: 'getBlockerDirectory',
  method: 'get',
  path: '/v1/projects/{projectId}/blocker-directory',
  summary: 'The companies, places and activities the register names',
  tags: ['blockers'],
  responses: { 200: { description: 'The names.', schema: blockerDirectorySchema }, ...common },
});

export const raiseBlockerRoute = defineRoute({
  operationId: 'raiseBlocker',
  method: 'post',
  path: '/v1/projects/{projectId}/blockers',
  summary: 'Raise a blocker',
  tags: ['blockers'],
  idempotency: 'optional',
  responses: {
    200: { description: 'The blocker already raised.', schema: raisedBlockerSchema },
    201: { description: 'Raised.', schema: raisedBlockerSchema },
    422: problem(
      'MONEY_IN_TEXT, REFERENCE_INVALID, BLOCKER_PROXY_REQUIRED, BLOCKER_HOLDER_UNRESOLVED, BLOCKER_HOLDER_AMBIGUOUS, CLIENT_ID_REUSED, IDEMPOTENCY_KEY_REUSED or STAGE_GATE_CLOSED.',
    ),
    ...common,
  },
});

const stepRoute = (
  step: string,
  operationId: string,
  summary: string,
  refusals = 'MONEY_IN_TEXT, IDEMPOTENCY_KEY_REUSED or STAGE_GATE_CLOSED.',
) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `/v1/projects/{projectId}/blockers/{blockerId}/${step}`,
    summary,
    tags: ['blockers'],
    idempotency: 'required',
    responses: {
      200: { description: 'The blocker.', schema: blockerSchema },
      400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
      409: problem(
        'STALE_VERSION, CONFLICT when the state does not allow the step, or IDEMPOTENCY_IN_PROGRESS.',
      ),
      422: problem(refusals),
      428: problem('PRECONDITION_REQUIRED.'),
      ...common,
    },
  });

export const acknowledgeBlockerRoute = stepRoute(
  'acknowledge',
  'acknowledgeBlocker',
  'The blocking side has seen it',
);
export const resolveBlockerRoute = stepRoute('resolve', 'resolveBlocker', 'Cleared');
export const confirmBlockerRoute = stepRoute('confirm', 'confirmBlocker', 'Cleared, confirmed');
export const reopenBlockerRoute = stepRoute('reopen', 'reopenBlocker', 'Not cleared');
export const escalateBlockerRoute = stepRoute('escalate', 'escalateBlocker', 'Raise its level');
export const redateBlockerRoute = stepRoute(
  'redate',
  'redateBlocker',
  'The blocking side sets or changes the clear date',
  'BLOCKER_NOT_OPEN, MONEY_IN_TEXT, IDEMPOTENCY_KEY_REUSED or STAGE_GATE_CLOSED.',
);
export const cancelBlockerRoute = stepRoute(
  'cancel',
  'cancelBlocker',
  'The raiser withdraws it',
  'BLOCKER_NOT_OPEN, MONEY_IN_TEXT, IDEMPOTENCY_KEY_REUSED or STAGE_GATE_CLOSED.',
);
export const reassignBlockerRoute = stepRoute(
  'reassign',
  'reassignBlocker',
  'Hand it to another company',
  'BLOCKER_NOT_OPEN, BLOCKER_SOURCE_ALREADY_ASSIGNED, BLOCKER_PROXY_REQUIRED, REFERENCE_INVALID, MONEY_IN_TEXT, IDEMPOTENCY_KEY_REUSED or STAGE_GATE_CLOSED.',
);

export const BLOCKER_ROUTES = [
  listBlockersRoute,
  getBlockerRoute,
  editBlockerRoute,
  getBlockerDirectoryRoute,
  raiseBlockerRoute,
  acknowledgeBlockerRoute,
  resolveBlockerRoute,
  confirmBlockerRoute,
  reopenBlockerRoute,
  escalateBlockerRoute,
  redateBlockerRoute,
  cancelBlockerRoute,
  reassignBlockerRoute,
] as const;
