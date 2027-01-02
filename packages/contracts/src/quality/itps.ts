/**
 * Inspection and test plans (design `docs/design/04-itp.md`, slice ITP-1): drafting, approval and
 * activation. The approval is a decision of the approval engine
 * (`POST /workflow/steps/{stepId}/decisions`), so no route here records one. No field holds money.
 */
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';

export const ITP_STATUSES = ['draft', 'submitted', 'approved', 'active', 'closed'] as const;
export type ItpStatus = (typeof ITP_STATUSES)[number];
export const ITP_POINT_TYPES = ['hold', 'witness', 'surveillance'] as const;
export type ItpPointType = (typeof ITP_POINT_TYPES)[number];
export const ITP_LIMITS = {
  title: 200,
  text: 2_000,
  clause: 200,
  itemText: 500,
  points: 100,
  checklistItems: 50,
  noticeHours: 720,
  page: 100,
} as const;

const lang = z.enum(['en', 'ar']);
const instant = z.iso.datetime();
// A trade code: accepts 'CIVIL' or 'MEP-2', rejects 'civil works' (a space).
const disciplineCode = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,32}$/)
  .transform((code) => code.toUpperCase());

/** One item a work inspection of the point copies into its checklist. */
const checklistItemSchema = z.strictObject({
  // The name of an item: accepts 'rebar_cover', rejects 'Rebar cover'.
  itemKey: z.string().regex(/^[a-z0-9_]{1,64}$/),
  textEn: visibleTextSchema(ITP_LIMITS.itemText),
  textAr: visibleTextSchema(ITP_LIMITS.itemText),
  mandatory: z.boolean(),
});
export type ItpChecklistItem = z.infer<typeof checklistItemSchema>;

const unique = <Item>(items: readonly Item[], key: (item: Item) => unknown): boolean =>
  new Set(items.map(key)).size === items.length;

const pointSchema = z.strictObject({
  /** The order of the work: a lower step is an earlier point. */
  stepNo: z.number().int().min(1).max(999),
  pointType: z.enum(ITP_POINT_TYPES),
  title: visibleTextSchema(ITP_LIMITS.title),
  /** R-4: may be left out while drafting, never at submit. */
  criteria: visibleTextSchema(ITP_LIMITS.text).optional(),
  noticeHours: z.number().int().min(0).max(ITP_LIMITS.noticeHours),
  checklist: z
    .array(checklistItemSchema)
    .max(ITP_LIMITS.checklistItems)
    .refine((items) => unique(items, (item) => item.itemKey), {
      error: 'Each checklist item has its own key.',
    }),
});
export type ItpPoint = z.infer<typeof pointSchema>;

/** A draft is written whole: a point or a field left out is removed. */
export const writeItpRequestSchema = z.strictObject({
  title: visibleTextSchema(ITP_LIMITS.title),
  disciplineCode,
  wbsNodeId: z.uuid(),
  specClause: visibleTextSchema(ITP_LIMITS.clause).optional(),
  lang,
  points: z
    .array(pointSchema)
    .max(ITP_LIMITS.points)
    .refine((points) => unique(points, (point) => point.stepNo), {
      error: 'Each point has its own step number.',
    }),
});
export type WriteItpRequest = z.infer<typeof writeItpRequestSchema>;

export const itpSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  status: z.enum(ITP_STATUSES),
  title: z.string(),
  disciplineCode: z.string(),
  wbsNodeId: z.uuid(),
  /** The contractor that wrote the plan. */
  ownerOrgId: z.uuid(),
  rowVersion: z.number().int(),
});
export type ItpSummary = z.infer<typeof itpSummarySchema>;

export const itpListSchema = z.object({
  items: z.array(itpSummarySchema),
  nextCursor: z.string().nullable(),
});
export type ItpList = z.infer<typeof itpListSchema>;

export const listItpsQuerySchema = z.strictObject({
  status: z.enum(ITP_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(ITP_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListItpsQuery = z.infer<typeof listItpsQuerySchema>;

export const itpDetailSchema = itpSummarySchema.extend({
  specClause: z.string().nullable(),
  lang,
  points: z.array(
    z.object({
      id: z.uuid(),
      stepNo: z.number().int(),
      pointType: z.enum(ITP_POINT_TYPES),
      title: z.string(),
      criteria: z.string().nullable(),
      noticeHours: z.number().int(),
      checklist: z.array(checklistItemSchema),
    }),
  ),
  submittedAt: instant.nullable(),
  approvedAt: instant.nullable(),
  activatedAt: instant.nullable(),
  closedAt: instant.nullable(),
  /** Why the consultant returned it, while it waits to be sent again. */
  returnReason: z.string().nullable(),
  /** The step the plan is approved or returned on, for whoever may decide it. */
  openStep: z.object({ stepId: z.uuid(), rowVersion: z.number().int() }).nullable(),
});
export type ItpDetail = z.infer<typeof itpDetailSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const BASE = '/v1/projects/{projectId}/itps';
const ONE = `${BASE}/{itpId}`;
const tags = ['quality'];
const hidden = problem('Missing, or not one the caller’s company may see');
const written = {
  200: { description: 'The plan after the change', schema: itpDetailSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listItpsRoute = defineRoute({
  operationId: 'listItps',
  method: 'get',
  path: BASE,
  summary: 'Inspection and test plans the caller may see, newest first.',
  tags,
  responses: {
    200: { description: 'The plans', schema: itpListSchema },
    400: problem('Invalid query'),
    403: problem('Not allowed'),
    404: problem('No such project for this caller'),
  },
});

export const getItpRoute = defineRoute({
  operationId: 'getItp',
  method: 'get',
  path: ONE,
  summary: 'One plan with its points in order.',
  tags,
  responses: {
    200: { description: 'The plan', schema: itpDetailSchema },
    403: problem('Not allowed'),
    404: hidden,
  },
});

export const createItpRoute = defineRoute({
  operationId: 'createItp',
  method: 'post',
  path: BASE,
  summary: 'Write a plan as a draft. Needs `Idempotency-Key`.',
  tags,
  responses: {
    201: { description: 'The draft', schema: itpDetailSchema },
    400: written[400],
    403: written[403],
    404: hidden,
    409: written[409],
    422: written[422],
    428: written[428],
  },
});

export const editItpRoute = defineRoute({
  operationId: 'editItp',
  method: 'put',
  path: ONE,
  summary: 'Rewrite a draft with its points. Needs `If-Match`.',
  tags,
  responses: written,
});

const change = (operationId: string, path: string, summary: string) =>
  defineRoute({
    operationId,
    method: 'post',
    path: `${ONE}/${path}`,
    summary: `${summary} Needs \`If-Match\` and \`Idempotency-Key\`.`,
    tags,
    responses: written,
  });

export const submitItpRoute = change('submitItp', 'submit', 'Send a draft to the consultant.');
export const activateItpRoute = change('activateItp', 'activate', 'Put an approved plan to use.');
export const closeItpRoute = change('closeItp', 'close', 'Close an active plan.');

export const ITP_ROUTES = [
  listItpsRoute,
  getItpRoute,
  createItpRoute,
  editItpRoute,
  submitItpRoute,
  activateItpRoute,
  closeItpRoute,
] as const;
