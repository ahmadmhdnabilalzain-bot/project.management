import {
  BLOCKER_CAUSE_CLASSES,
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_SOURCE_TYPES,
  BLOCKER_STATUSES,
  type BlockerSourceType,
  defineRoute,
  LIST_CURSOR_MAX,
  PROBLEM_CONTENT_TYPE,
  problemDetailsSchema,
} from '@pm/contracts';
import { z } from 'zod';

// TODO(P3-contracts): move these schemas and routes into `@pm/contracts` (and `ALL_ROUTES`) with
// the other module contracts, so they appear in the published OpenAPI document.

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
const MAX_DESCRIPTION = 4000;
const SOURCE_TYPES = Object.keys(BLOCKER_SOURCE_TYPES) as [
  BlockerSourceType,
  ...BlockerSourceType[],
];

/** Raising lives in `@pm/contracts`: the web app raises a blocker too. */
export {
  blockerChoicesRoute,
  raiseBlockerRequestSchema,
  raiseBlockerRoute,
  raisedBlockerSchema,
  sourceSchema,
  type BlockerChoices,
  type RaiseBlockerRequest,
} from '@pm/contracts';

export const idParamSchema = z.uuid();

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
  locationId: z.uuid().optional(),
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

export const blockerListSchema = z.object({
  items: z.array(blockerSchema),
  nextCursor: z.string().nullable(),
});
export type BlockerListResponse = z.infer<typeof blockerListSchema>;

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
  responses: { 200: { description: 'The blocker.', schema: blockerSchema }, ...common },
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
