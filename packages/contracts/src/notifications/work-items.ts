import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT, notificationSchema } from './routes.js';

/** My Work (ADR-0015 D2): what waits for the signed-in person. */
export const listWorkItemsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
  /** The language the screen is shown in. Without it, the one stored for the person. */
  language: z.enum(['en', 'ar']).optional(),
  /** Narrows the list. A project the person has no part in gives an empty one. */
  'filter[project]': z.uuid().optional(),
  'filter[recordType]': z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,63}$/)
    .optional(),
  'filter[overdue]': z.literal('true').optional(),
  'filter[dueAt.lte]': z.iso.datetime().optional(),
});
export type ListWorkItemsQuery = z.infer<typeof listWorkItemsQuerySchema>;

/**
 * What a work item asks of the person. A closed list, so that a screen has words for each: a new
 * source of work, such as the actions of a meeting, adds its kinds here.
 */
export const WORK_KINDS = [
  'contractorCheck',
  'consultantReview',
  /** A step of an approval chain that has no kind of its own. */
  'step',
  /** Their own company's record came back: revise it, or it was rejected. */
  'resubmitReturned',
  'resubmitRejected',
  /** An action of a meeting their company was asked to do, or has to do again. */
  'actionDo',
  /** An action their company checks: reported done, or the day of the check has come. */
  'actionCheck',
  /** A request for information waits: to be answered, replied to, or closed. */
  'rfiAnswer',
  'rfiReply',
  'rfiClose',
  'rfiResend',
] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export const workItemSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  kind: z.enum(WORK_KINDS),
  dueAt: z.iso.datetime({ precision: 6 }).nullable(),
  overdue: z.boolean(),
  /** When it reached the person. */
  since: z.iso.datetime(),
  /** The record as the person may see it now. It names no other person. */
  record: notificationSchema.shape.record,
});
export type WorkItemResponse = z.infer<typeof workItemSchema>;

export const workItemListSchema = z.object({
  data: z.array(workItemSchema),
  page: z.object({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type WorkItemListResponse = z.infer<typeof workItemListSchema>;

const badgeSchema = z.object({ count: z.int().min(0), capped: z.boolean() });
export const workItemCountsSchema = z.object({ open: badgeSchema, overdue: badgeSchema });
export type WorkItemCountsResponse = z.infer<typeof workItemCountsSchema>;

const BASE = '/v1/me/work-items';
const tags = ['my work'];

export const listWorkItemsRoute = defineRoute({
  operationId: 'listMyWorkItems',
  method: 'get',
  path: BASE,
  summary: 'What waits for the caller: overdue first, then by due date (keyset pagination)',
  tags,
  responses: {
    200: {
      description:
        'A page of work items. It can hold fewer than the limit while nextCursor is set: what the caller may no longer open is left out.',
      schema: workItemListSchema,
    },
    400: {
      description: 'A parameter or the cursor is not valid.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
  },
});

export const countWorkItemsRoute = defineRoute({
  operationId: 'countMyWorkItems',
  method: 'get',
  path: `${BASE}/counts`,
  summary: 'How many visible items wait and how many are overdue, each capped at 99',
  tags,
  responses: { 200: { description: 'The counts.', schema: workItemCountsSchema } },
});
