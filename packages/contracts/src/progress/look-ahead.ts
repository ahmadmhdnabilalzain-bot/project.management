import { z } from 'zod';
import { moneyFreeText } from '../money-guard/zod.js';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';

/**
 * The manual look-ahead list (design `live-progress-report.md` §8.4, R1): the activities of the
 * coming weeks and what still stands in their way. Somebody writes the list; nothing is generated
 * from the programme before release 2.
 */

/** One answer holds them all, so a project may not have more. */
export const MAX_LOOK_AHEAD_ITEMS = 500;
export const LOOK_AHEAD_WINDOWS = [2, 4, 6] as const;
export const LOOK_AHEAD_STATUSES = ['planned', 'done', 'dropped'] as const;
export const CONSTRAINT_CATEGORIES = [
  'drawing',
  'submittal',
  'material',
  'rfi',
  'permit',
  'manpower',
  'equipment',
  'predecessor',
  'other',
] as const;
export const CONSTRAINT_STATES = ['clear', 'at_risk', 'blocked'] as const;

const day = z.iso.date();
const date = day.refine((value) => value >= '2000-01-01' && value <= '2099-12-31', 'OUT_OF_RANGE');

const constraint = z.strictObject({
  category: z.enum(CONSTRAINT_CATEGORIES),
  state: z.enum(CONSTRAINT_STATES),
  note: moneyFreeText(z.string().trim().min(1).max(200)).nullable(),
});
export type LookAheadConstraint = z.infer<typeof constraint>;

/** Each category at most once: two states for one thing would say nothing. */
const constraints = z
  .array(constraint)
  .max(CONSTRAINT_CATEGORIES.length)
  .refine(
    (list) => new Set(list.map((item) => item.category)).size === list.length,
    'DUPLICATE_VALUE',
  );

export const lookAheadItemSchema = z.strictObject({
  id: z.uuid(),
  activityId: z.uuid(),
  activityCode: z.string(),
  activityNameEn: z.string(),
  activityNameAr: z.string().nullable(),
  plannedStart: day,
  plannedFinish: day,
  status: z.enum(LOOK_AHEAD_STATUSES),
  constraints: z.array(constraint),
  /** The worst state of its constraints; `clear` with none. */
  readiness: z.enum(CONSTRAINT_STATES),
  rowVersion: z.number().int().min(1),
});
export type LookAheadItem = z.infer<typeof lookAheadItemSchema>;

export const lookAheadListSchema = z.strictObject({
  today: day,
  data: z.array(lookAheadItemSchema).max(MAX_LOOK_AHEAD_ITEMS),
});
export type LookAheadList = z.infer<typeof lookAheadListSchema>;

export const lookAheadQuerySchema = z.strictObject({
  /** Only planned items that touch the next 2, 4 or 6 weeks; left out, every item. */
  weeks: z.enum(['2', '4', '6']).optional(),
});
export type LookAheadQuery = z.infer<typeof lookAheadQuerySchema>;

export const createLookAheadItemSchema = z.strictObject({
  activityId: z.uuid(),
  plannedStart: date,
  plannedFinish: date,
  constraints: constraints.default([]),
});
export type CreateLookAheadItem = z.infer<typeof createLookAheadItemSchema>;

export const updateLookAheadItemSchema = z
  .strictObject({
    plannedStart: date,
    plannedFinish: date,
    constraints,
    status: z.enum(LOOK_AHEAD_STATUSES),
  })
  .partial();
export type UpdateLookAheadItem = z.infer<typeof updateLookAheadItemSchema>;

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  400: problem('Bad query.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body or header.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the item does not exist for the caller.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const BASE = '/v1/projects/{projectId}/look-ahead';
const tags = ['progress'];

export const listLookAheadRoute = defineRoute({
  operationId: 'listLookAhead',
  method: 'get',
  path: BASE,
  summary: 'The look-ahead list by planned start',
  tags,
  responses: { 200: { description: 'The items.', schema: lookAheadListSchema }, ...readProblems },
});

export const createLookAheadItemRoute = defineRoute({
  operationId: 'createLookAheadItem',
  method: 'post',
  path: BASE,
  summary: 'Put an activity on the look-ahead list',
  tags,
  responses: { 201: { description: 'The item.', schema: lookAheadItemSchema }, ...writeProblems },
});

export const updateLookAheadItemRoute = defineRoute({
  operationId: 'updateLookAheadItem',
  method: 'patch',
  path: `${BASE}/{itemId}`,
  summary: 'Change an item of the look-ahead list (`If-Match`)',
  tags,
  responses: {
    200: { description: 'The item.', schema: lookAheadItemSchema },
    ...writeProblems,
    428: problem('`If-Match` is missing.'),
  },
});
