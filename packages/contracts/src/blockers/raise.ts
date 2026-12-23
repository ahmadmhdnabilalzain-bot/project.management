/**
 * Raising a blocker, and what the form offers. Here rather than in the API because the web app
 * raises one too, later for a draft written without a signal (docs/design/offline-drafts.md).
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  BLOCKER_IMPACT_LEVELS,
  BLOCKER_REASON_CATEGORIES,
  BLOCKER_SOURCE_KINDS,
  BLOCKER_SOURCE_TYPES,
  type BlockerSourceType,
} from './constants.js';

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
const refusals = {
  401: problem('Not signed in.'),
  403: problem('Not permitted.'),
  404: problem('Not found, or not visible to the caller.'),
};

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
    ...refusals,
  },
});

/** More activities than this are not offered; the answer says so. */
export const BLOCKER_CHOICES_MAX_ACTIVITIES = 2000;

/** The same for places. */
export const BLOCKER_CHOICES_MAX_PLACES = 2000;

export const blockerChoicesSchema = z.object({
  /** The caller's company: the one that is blocked, unless the form says otherwise. */
  organisationId: z.uuid(),
  activities: z.array(
    z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAr: z.string().nullable() }),
  ),
  activitiesTruncated: z.boolean(),
  /** The places at which this person may raise, in the order of the tree. */
  locations: z.array(
    z.object({ id: z.uuid(), code: z.string(), nameEn: z.string(), nameAr: z.string().nullable() }),
  ),
  locationsTruncated: z.boolean(),
  /** Whether this person may raise only when a place is named. */
  locationRequired: z.boolean(),
  companies: z.array(
    z.object({ organisationId: z.uuid(), nameEn: z.string(), nameAr: z.string().nullable() }),
  ),
});
export type BlockerChoices = z.infer<typeof blockerChoicesSchema>;

export const blockerChoicesRoute = defineRoute({
  operationId: 'getBlockerChoices',
  method: 'get',
  path: '/v1/projects/{projectId}/blocker-choices',
  summary: 'The places, activities and companies a new blocker can name',
  tags: ['blockers'],
  responses: { 200: { description: 'The choices.', schema: blockerChoicesSchema }, ...refusals },
});
