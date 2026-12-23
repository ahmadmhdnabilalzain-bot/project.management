import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type ResponseContract } from '../route-contract.js';

/**
 * Weight sets (design `live-progress-report.md` §2.2 and §9). A weight is a share among siblings in
 * basis points. It says how much an item counts in the programme, never what it costs.
 */
const BP_FULL = 10_000;
/** A large project has about 5,000 nodes (design §12.1); this is twice that. */
export const MAX_WEIGHT_NODES = 10_000;
const MAX_ISSUES = 100;

const rowVersion = z.number().int().min(1);
const status = z.enum(['draft', 'active', 'superseded']);
const basis = z.enum(['equal', 'manual', 'effort', 'manual_declared']);

export const createWeightSetSchema = z.strictObject({
  /** `effort` sets come with the baseline import, which carries the man-hours. */
  basis: z.enum(['equal', 'manual', 'manual_declared']),
});
export type CreateWeightSet = z.infer<typeof createWeightSetSchema>;

export const replaceWeightsSchema = z.strictObject({
  weights: z
    .array(z.strictObject({ wbsNodeId: z.uuid(), weightBp: z.number().int().min(1).max(BP_FULL) }))
    .max(MAX_WEIGHT_NODES),
});
export type ReplaceWeights = z.infer<typeof replaceWeightsSchema>;

export const weightSetSchema = z.object({
  id: z.uuid(),
  versionNo: z.number().int().min(1),
  status,
  basis,
  activatedAt: z.iso.datetime().nullable(),
  rowVersion,
});
export type WeightSet = z.infer<typeof weightSetSchema>;

/** Why a draft cannot be activated yet, one entry per sibling group. */
export const weightIssueSchema = z.object({
  code: z.enum([
    'PROGRESS_WEIGHT_INCOMPLETE',
    'PROGRESS_WEIGHT_NOT_POSITIVE',
    'PROGRESS_WEIGHT_SUM_INVALID',
  ]),
  parentCode: z.string(),
  actualSum: z.number().int().nullable(),
});

export const weightSetDetailSchema = z.object({
  ...weightSetSchema.shape,
  /** Empty when the set may be activated; only a draft is checked. At most 100. */
  issues: z.array(weightIssueSchema).max(MAX_ISSUES),
});
export type WeightSetDetail = z.infer<typeof weightSetDetailSchema>;

export const weightNodeSchema = z.object({
  wbsNodeId: z.uuid(),
  parentNodeId: z.uuid().nullable(),
  code: z.string(),
  name: z.string(),
  /** Null: the node has no weight in this set, so it counts for nothing. */
  weightBp: z.number().int().min(1).max(BP_FULL).nullable(),
});

const page = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });
export const weightSetPageSchema = z.object({ data: z.array(weightSetSchema), page });
export type WeightSetPage = z.infer<typeof weightSetPageSchema>;
export const weightNodePageSchema = z.object({ data: z.array(weightNodeSchema), page });
export type WeightNodePage = z.infer<typeof weightNodePageSchema>;

export const progressListQuerySchema = z.strictObject({
  cursor: z.string().max(LIST_CURSOR_MAX, 'CURSOR_INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ProgressListQuery = z.infer<typeof progressListQuerySchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  400: problem('Bad query.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project or the set does not exist for the caller.'),
  422: problem('The project has no main contractor, or no WBS.'),
};

const writeProblems = {
  400: problem('Bad body or header.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the set does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const versioned = { ...writeProblems, 428: problem('`If-Match` is missing.') };

const BASE = '/v1/projects/{projectId}/progress/weight-sets';
const tags = ['progress'];

export const listWeightSetsRoute = defineRoute({
  operationId: 'listWeightSets',
  method: 'get',
  path: BASE,
  summary: 'Weight sets of the project, newest first',
  tags,
  responses: { 200: { description: 'A page.', schema: weightSetPageSchema }, ...readProblems },
});

export const getWeightSetRoute = defineRoute({
  operationId: 'getWeightSet',
  method: 'get',
  path: `${BASE}/{weightSetId}`,
  summary: 'One weight set and, for a draft, what stands between it and activation',
  tags,
  responses: { 200: { description: 'The set.', schema: weightSetDetailSchema }, ...readProblems },
});

export const listWeightNodesRoute = defineRoute({
  operationId: 'listWeightNodes',
  method: 'get',
  path: `${BASE}/{weightSetId}/weights`,
  summary: 'One page of the WBS in tree order with the weights of a set',
  tags,
  responses: { 200: { description: 'A page.', schema: weightNodePageSchema }, ...readProblems },
});

export const createWeightSetRoute = defineRoute({
  operationId: 'createWeightSet',
  method: 'post',
  path: BASE,
  summary: 'Create a draft weight set',
  tags,
  responses: { 201: { description: 'The draft.', schema: weightSetSchema }, ...writeProblems },
});

export const replaceWeightsRoute = defineRoute({
  operationId: 'replaceWeights',
  method: 'put',
  path: `${BASE}/{weightSetId}/weights`,
  summary: 'Replace the weights of a draft (`If-Match`)',
  tags,
  responses: { 200: { description: 'The draft.', schema: weightSetSchema }, ...versioned },
});

export const normaliseWeightSetRoute = defineRoute({
  operationId: 'normaliseWeightSet',
  method: 'post',
  path: `${BASE}/{weightSetId}/normalise`,
  summary: 'Rescale each sibling group of a draft to 10,000 (`If-Match`)',
  tags,
  responses: { 200: { description: 'The draft.', schema: weightSetSchema }, ...versioned },
});

export const activateWeightSetRoute = defineRoute({
  operationId: 'activateWeightSet',
  method: 'post',
  path: `${BASE}/{weightSetId}/activate`,
  summary: 'Check a draft and make it the weights in force (`If-Match`)',
  tags,
  responses: { 200: { description: 'The active set.', schema: weightSetSchema }, ...versioned },
});
