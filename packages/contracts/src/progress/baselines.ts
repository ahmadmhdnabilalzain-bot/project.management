import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX, type ResponseContract } from '../route-contract.js';

/**
 * A baseline from draft to locked (design `live-progress-report.md` §3.2): the main contractor
 * submits, the consultant gives or withholds a no-objection, the contractor locks, and the
 * consultant and the client record receipt.
 */
const note = moneyFreeText(z.string().trim().min(1).max(500));

/** An answer names the content it is about: the hash the reader was shown. */
const seen = z.string().regex(/^[0-9a-f]{64}$/);

export const approveBaselineSchema = z.strictObject({ programmeSha256: seen });
export type ApproveBaseline = z.infer<typeof approveBaselineSchema>;

export const returnBaselineSchema = z.strictObject({ programmeSha256: seen, comment: note });
export type ReturnBaseline = z.infer<typeof returnBaselineSchema>;

/** The first lock of a project has nothing to say, so it may come without a body. */
export const lockBaselineSchema = z
  .strictObject({
    /** Required for a revised baseline. */
    reason: note.optional(),
  })
  .prefault({});
export type LockBaseline = z.infer<typeof lockBaselineSchema>;

const isoDate = z.iso.date();

export const baselineDecisionSchema = z.object({
  decision: z.enum(['submitted', 'no_objection', 'returned', 'acknowledged']),
  organisationId: z.uuid(),
  comment: z.string().nullable(),
  at: z.iso.datetime(),
});

export const baselineSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['original', 'revised']),
  versionNo: z.number().int().min(1),
  status: z.enum(['draft', 'submitted', 'no_objection', 'returned', 'locked']),
  lockedAt: z.iso.datetime().nullable(),
  reason: z.string().nullable(),
  /** The hash of what was last sent; null for a draft never sent. An answer gives it back. */
  programmeSha256: z.string().nullable(),
  /**
   * False on a baseline locked before calendars were stored with them: its curves still read, and
   * nothing can be computed from working days for it.
   */
  calendarStored: z.boolean(),
  /** `approve`: locked only after a no-objection. `acknowledge`: locked first. */
  approvalMode: z.enum(['approve', 'acknowledge']),
  /** Oldest first, at most 100. */
  decisions: z.array(baselineDecisionSchema),
});
export type Baseline = z.infer<typeof baselineSchema>;

export const baselineItemSchema = z.object({
  wbsNodeId: z.uuid(),
  code: z.string(),
  name: z.string(),
  plannedStart: isoDate,
  plannedFinish: isoDate,
  totalFloatDays: z.number().int().nullable(),
  responsibleOrgId: z.uuid().nullable(),
});

const page = z.object({ limit: z.number().int(), nextCursor: z.string().nullable() });
export const baselinePageSchema = z.object({ data: z.array(baselineSchema), page });
export type BaselinePage = z.infer<typeof baselinePageSchema>;
export const baselineItemPageSchema = z.object({ data: z.array(baselineItemSchema), page });
export type BaselineItemPage = z.infer<typeof baselineItemPageSchema>;

export const baselineListQuerySchema = z.strictObject({
  cursor: z.string().max(LIST_CURSOR_MAX, 'CURSOR_INVALID').optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type BaselineListQuery = z.infer<typeof baselineListQuerySchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const problems = {
  400: problem('Bad body, query or `Idempotency-Key`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the baseline does not exist for the caller.'),
  409: problem('The same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the step; see `code`.'),
};

const BASE = '/v1/projects/{projectId}/baselines';
const tags = ['progress'];
const stored = { description: 'The baseline.', schema: baselineSchema };

export const listBaselinesRoute = defineRoute({
  operationId: 'listBaselines',
  method: 'get',
  path: BASE,
  summary: 'Baselines of the project, newest first',
  tags,
  responses: { 200: { description: 'A page.', schema: baselinePageSchema }, ...problems },
});

export const getBaselineRoute = defineRoute({
  operationId: 'getBaseline',
  method: 'get',
  path: `${BASE}/{baselineId}`,
  summary: 'One baseline with its decisions',
  tags,
  responses: { 200: stored, ...problems },
});

export const listBaselineItemsRoute = defineRoute({
  operationId: 'listBaselineItems',
  method: 'get',
  path: `${BASE}/{baselineId}/items`,
  summary: 'One page of the programme dates of a baseline',
  tags,
  responses: { 200: { description: 'A page.', schema: baselineItemPageSchema }, ...problems },
});

const step = (operationId: string, verb: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${BASE}/{baselineId}/${verb}`,
    summary,
    tags,
    responses: { 200: stored, ...problems },
  });

export const submitBaselineRoute = step(
  'submitBaseline',
  'submit',
  'Send a draft to the consultant',
);
export const approveBaselineRoute = step(
  'approveBaseline',
  'approve',
  'Give no-objection to a submitted baseline',
);
export const returnBaselineRoute = step(
  'returnBaseline',
  'return',
  'Withhold no-objection, with the reason',
);
export const lockBaselineRoute = step('lockBaseline', 'lock', 'Lock the baseline');
export const acknowledgeBaselineRoute = step(
  'acknowledgeBaseline',
  'acknowledge',
  'Record receipt of a locked baseline',
);
