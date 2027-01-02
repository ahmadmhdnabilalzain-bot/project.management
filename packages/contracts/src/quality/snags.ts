import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, LIST_CURSOR_MAX } from '../route-contract.js';
import { visibleTextSchema } from '../visible-text.js';
import { inspectionNodeSchema, namedSchema } from './inspections.js';

/**
 * Snags and snag lists (design `docs/design/04-quality.md` §2.8 and §3.4). Rectify, verify and
 * accept are decisions of the approval engine (`POST /workflow/steps/{stepId}/decisions`). A snag
 * is put on a drawing through the pin routes with record type `snag`.
 */

export const SNAG_STATUSES = [
  'open',
  'assigned',
  'rectified',
  'verified',
  'accepted',
  'waived',
] as const;
export type SnagStatus = (typeof SNAG_STATUSES)[number];
export const SNAG_ACTIONS = ['edit', 'assign', 'waive'] as const;
export type SnagAction = (typeof SNAG_ACTIONS)[number];
export const SNAG_CRITICALITIES = ['normal', 'critical'] as const;
export type SnagCriticality = (typeof SNAG_CRITICALITIES)[number];
/** Days to put right, by priority (spec 04 §5.7). */
export const SNAG_PRIORITY_DAYS = { 1: 3, 2: 7, 3: 14 } as const;
export type SnagPriority = keyof typeof SNAG_PRIORITY_DAYS;

export const SNAG_LIMITS = { title: 200, text: 2_000, page: 100, lists: 200, days: 366 } as const;

const disciplineCode = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,32}$/)
  .toUpperCase();
const lang = z.enum(['en', 'ar']);
const instant = z.iso.datetime();
const day = z.iso.date();
const priority = z.union([z.literal(1), z.literal(2), z.literal(3)]);

export const createSnagListRequestSchema = z.strictObject({
  nameEn: visibleTextSchema(SNAG_LIMITS.title),
  nameAr: visibleTextSchema(SNAG_LIMITS.title).optional(),
  scopeLocationNodeId: z.uuid(),
});
export type CreateSnagListRequest = z.infer<typeof createSnagListRequestSchema>;

export const snagListSchema = z.object({
  id: z.uuid(),
  nameEn: z.string(),
  nameAr: z.string().nullable(),
  scopeLocationNodeId: z.uuid(),
  location: inspectionNodeSchema,
});
export type SnagListRecord = z.infer<typeof snagListSchema>;
export const snagListsSchema = z.object({ items: z.array(snagListSchema) });
export type SnagLists = z.infer<typeof snagListsSchema>;

const snagFields = z.strictObject({
  title: visibleTextSchema(SNAG_LIMITS.title),
  description: visibleTextSchema(SNAG_LIMITS.text).optional(),
  lang,
  locationNodeId: z.uuid(),
  disciplineCode,
  priority,
  criticality: z.enum(SNAG_CRITICALITIES),
});

export const createSnagRequestSchema = snagFields.extend({ snagListId: z.uuid() });
export type CreateSnagRequest = z.infer<typeof createSnagRequestSchema>;
export const editSnagRequestSchema = snagFields;
export type EditSnagRequest = z.infer<typeof editSnagRequestSchema>;

export const assignSnagRequestSchema = z.strictObject({
  /** The company whose work it is. */
  assignedOrgId: z.uuid(),
  /** The main contractor that puts it right for a company without a sign-in (L-061). */
  fixingOrgId: z.uuid().optional(),
});
export type AssignSnagRequest = z.infer<typeof assignSnagRequestSchema>;

/** The client accepts the defect as it is. It is not a repair and is never shown as one. */
export const waiveSnagRequestSchema = z.strictObject({
  reason: visibleTextSchema(SNAG_LIMITS.text),
});
export type WaiveSnagRequest = z.infer<typeof waiveSnagRequestSchema>;

export const snagSummarySchema = z.object({
  id: z.uuid(),
  ref: z.string(),
  snagListId: z.uuid(),
  status: z.enum(SNAG_STATUSES),
  title: z.string(),
  locationNodeId: z.uuid(),
  disciplineCode: z.string(),
  priority,
  criticality: z.enum(SNAG_CRITICALITIES),
  dueOn: day.nullable(),
  assignedOrgId: z.uuid().nullable(),
  location: inspectionNodeSchema,
  assignedName: namedSchema.nullable(),
  rowVersion: z.number().int(),
});
export type SnagSummary = z.infer<typeof snagSummarySchema>;

export const snagPageSchema = z.object({
  items: z.array(snagSummarySchema),
  nextCursor: z.string().nullable(),
});
export type SnagPage = z.infer<typeof snagPageSchema>;

export const listSnagsQuerySchema = z.strictObject({
  snagListId: z.uuid().optional(),
  status: z.enum(SNAG_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(SNAG_LIMITS.page).default(50),
  cursor: z.string().min(1).max(LIST_CURSOR_MAX).optional(),
});
export type ListSnagsQuery = z.infer<typeof listSnagsQuerySchema>;

export const snagDetailSchema = snagSummarySchema.extend({
  description: z.string().nullable(),
  lang,
  ownerOrgId: z.uuid(),
  fixingOrgId: z.uuid().nullable(),
  loggedAt: instant,
  rectifiedAt: instant.nullable(),
  verifiedAt: instant.nullable(),
  acceptedAt: instant.nullable(),
  waivedAt: instant.nullable(),
  waivedReason: z.string().nullable(),
  history: z.array(
    z.object({
      from: z.enum(SNAG_STATUSES).nullable(),
      to: z.enum(SNAG_STATUSES),
      at: instant,
      /** What the decider of a step wrote, above all why the repair came back; else `null`. */
      comment: z.string().nullable(),
    }),
  ),
  ownerName: namedSchema,
  fixingName: namedSchema.nullable(),
  /** What the caller may do now, besides deciding `openStep`. */
  actions: z.array(z.enum(SNAG_ACTIONS)),
  /** The step the caller may decide now. */
  openStep: z.object({ stepId: z.uuid(), rowVersion: z.number().int() }).nullable(),
});
export type SnagDetail = z.infer<typeof snagDetailSchema>;

/** What the forms of a snag offer the caller. */
export const snagChoicesSchema = z.object({
  /** `false`: the caller logs no snags and starts no list; the trade and place lists are empty. */
  canLog: z.boolean(),
  disciplines: z.array(z.string()),
  /** The caller may log a trade that `disciplines` does not name. */
  anyDiscipline: z.boolean(),
  locations: z.array(inspectionNodeSchema.extend({ only: z.array(z.string()).optional() })),
  /** The companies whose work a snag can be; empty unless the caller assigns. */
  companies: z.array(namedSchema.extend({ id: z.uuid(), signsIn: z.boolean() })),
  /** The companies that repair for one without a sign-in. */
  mainContractors: z.array(namedSchema.extend({ id: z.uuid() })),
});
export type SnagChoices = z.infer<typeof snagChoicesSchema>;

export const snagBurndownSchema = z.object({
  /** Snags still open at the end of each day (UAE), oldest first. */
  days: z.array(z.object({ day, open: z.number().int(), logged: z.number().int() })),
});
export type SnagBurndown = z.infer<typeof snagBurndownSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const LISTS = `${PROJECT}/snag-lists`;
const SNAGS = `${PROJECT}/snags`;
const ONE = `${SNAGS}/{snagId}`;
const tags = ['quality'];
const hidden = problem('Missing, or not one the caller’s company may see');
const read = { 400: problem('Invalid request'), 403: problem('Not allowed'), 404: hidden };
const written = {
  ...read,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const snagChoicesRoute = defineRoute({
  operationId: 'getSnagChoices',
  method: 'get',
  path: `${PROJECT}/snag-choices`,
  summary: 'The trades, places and companies the forms of a snag offer the caller.',
  tags,
  responses: { 200: { description: 'The choices', schema: snagChoicesSchema }, ...read },
});
export const listSnagListsRoute = defineRoute({
  operationId: 'listSnagLists',
  method: 'get',
  path: LISTS,
  summary: 'The snagging rounds of a project.',
  tags,
  responses: { 200: { description: 'The lists', schema: snagListsSchema }, ...read },
});
export const createSnagListRoute = defineRoute({
  operationId: 'createSnagList',
  method: 'post',
  path: LISTS,
  summary: 'Open a snagging round on a building, floor or zone. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: { description: 'The list', schema: snagListSchema }, ...written },
});
export const snagBurndownRoute = defineRoute({
  operationId: 'getSnagBurndown',
  method: 'get',
  path: `${LISTS}/{snagListId}/burndown`,
  summary: 'Open snags of a list, day by day.',
  tags,
  responses: { 200: { description: 'The days', schema: snagBurndownSchema }, ...read },
});
export const listSnagsRoute = defineRoute({
  operationId: 'listSnags',
  method: 'get',
  path: SNAGS,
  summary: 'Snags the caller may see, newest first.',
  tags,
  responses: { 200: { description: 'The snags', schema: snagPageSchema }, ...read },
});
export const getSnagRoute = defineRoute({
  operationId: 'getSnag',
  method: 'get',
  path: ONE,
  summary: 'One snag with its history.',
  tags,
  responses: { 200: { description: 'The snag', schema: snagDetailSchema }, ...read },
});
export const createSnagRoute = defineRoute({
  operationId: 'createSnag',
  method: 'post',
  path: SNAGS,
  summary: 'Log a snag. Needs `Idempotency-Key`.',
  tags,
  responses: { 201: { description: 'The snag', schema: snagDetailSchema }, ...written },
});
export const editSnagRoute = defineRoute({
  operationId: 'editSnag',
  method: 'put',
  path: ONE,
  summary: 'Rewrite a snag that is open or assigned. Needs `If-Match`.',
  tags,
  responses: { 200: { description: 'The snag', schema: snagDetailSchema }, ...written },
});
export const assignSnagRoute = defineRoute({
  operationId: 'assignSnag',
  method: 'post',
  path: `${ONE}/assign`,
  summary: 'Give an open snag to a company. Needs `If-Match` and `Idempotency-Key`.',
  tags,
  responses: { 200: { description: 'The snag', schema: snagDetailSchema }, ...written },
});

export const waiveSnagRoute = defineRoute({
  operationId: 'waiveSnag',
  method: 'post',
  path: `${ONE}/waive`,
  summary: 'The client waives an open snag. Needs `If-Match` and `Idempotency-Key`.',
  tags,
  responses: { 200: { description: 'The snag', schema: snagDetailSchema }, ...written },
});

export const SNAG_ROUTES = [
  snagChoicesRoute,
  listSnagListsRoute,
  createSnagListRoute,
  snagBurndownRoute,
  listSnagsRoute,
  getSnagRoute,
  createSnagRoute,
  editSnagRoute,
  assignSnagRoute,
  waiveSnagRoute,
] as const;
