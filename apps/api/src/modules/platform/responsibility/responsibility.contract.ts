import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import {
  RESPONSIBILITY_KINDS,
  RESPONSIBILITY_STATUSES,
} from '../../../platform/database/schema/index.js';

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
/** The same bound as the CHECK constraints on `note` and `retired_reason`. */
const MAX_NOTE = 280;

export const idParamSchema = z.uuid();
const text = z.string().trim().min(1).max(MAX_NOTE);

const oneScope = (body: { tradeId?: string | undefined; wbsNodeId?: string | undefined }) =>
  (body.tradeId === undefined) !== (body.wbsNodeId === undefined);

export const createResponsibilityRequestSchema = z
  .strictObject({
    kind: z.enum(RESPONSIBILITY_KINDS),
    tradeId: z.uuid().optional(),
    wbsNodeId: z.uuid().optional(),
    lbsNodeId: z.uuid().optional(),
    responsibleParticipantId: z.uuid(),
    note: text.optional(),
  })
  .refine(oneScope, { error: 'exactly one of a trade and a work package', path: ['tradeId'] });
export type CreateResponsibilityRequest = z.infer<typeof createResponsibilityRequestSchema>;

export const changeResponsibilityRequestSchema = z
  .strictObject({
    responsibleParticipantId: z.uuid().optional(),
    note: text.nullable().optional(),
  })
  .refine((body) => body.responsibleParticipantId !== undefined || body.note !== undefined, {
    error: 'nothing to change',
    path: ['responsibleParticipantId'],
  });
export type ChangeResponsibilityRequest = z.infer<typeof changeResponsibilityRequestSchema>;

export const retireResponsibilityRequestSchema = z.strictObject({ reason: text });
export type RetireResponsibilityRequest = z.infer<typeof retireResponsibilityRequestSchema>;

export const listResponsibilityQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
  kind: z.enum(RESPONSIBILITY_KINDS).optional(),
  tradeId: z.uuid().optional(),
  wbsNodeId: z.uuid().optional(),
  lbsNodeId: z.uuid().optional(),
  participantId: z.uuid().optional(),
  status: z.enum(RESPONSIBILITY_STATUSES).optional(),
});
export type ListResponsibilityQuery = z.infer<typeof listResponsibilityQuerySchema>;

export const resolveResponsibilityQuerySchema = z
  .strictObject({
    kind: z.enum(RESPONSIBILITY_KINDS),
    tradeId: z.uuid().optional(),
    wbsNodeId: z.uuid().optional(),
    lbsNodeId: z.uuid().optional(),
  })
  .refine((query) => query.tradeId !== undefined || query.wbsNodeId !== undefined, {
    error: 'a trade or an activity is required',
    path: ['tradeId'],
  });
export type ResolveResponsibilityQuery = z.infer<typeof resolveResponsibilityQuerySchema>;

export const responsibilityRowSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  kind: z.enum(RESPONSIBILITY_KINDS),
  tradeId: z.uuid().nullable(),
  wbsNodeId: z.uuid().nullable(),
  lbsNodeId: z.uuid().nullable(),
  responsibleParticipantId: z.uuid(),
  responsibleOrgId: z.uuid(),
  note: z.string().nullable(),
  status: z.enum(RESPONSIBILITY_STATUSES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  rowVersion: z.number().int(),
});
export type ResponsibilityRowResponse = z.infer<typeof responsibilityRowSchema>;

export const responsibilityListSchema = z.object({
  data: z.array(responsibilityRowSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type ResponsibilityListResponse = z.infer<typeof responsibilityListSchema>;

export const resolutionSchema = z.object({
  outcome: z.enum(['resolved', 'ambiguous', 'none']),
  rows: z.array(responsibilityRowSchema),
});
export type ResolutionResponse = z.infer<typeof resolutionSchema>;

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
const BASE = '/v1/projects/{projectId}/responsibility-rows';
const tags = ['responsibility'];
const ok = { description: 'The row.', schema: responsibilityRowSchema };

export const listResponsibilityRoute = defineRoute({
  operationId: 'listResponsibilityRows',
  method: 'get',
  path: BASE,
  summary: 'The matrix rows the caller may see',
  tags,
  responses: { 200: { description: 'A page.', schema: responsibilityListSchema }, ...common },
});

export const resolveResponsibilityRoute = defineRoute({
  operationId: 'resolveResponsibility',
  method: 'get',
  path: `${BASE}/resolve`,
  summary: 'Who answers for a trade or an activity at a place',
  tags,
  responses: { 200: { description: 'The suggestion.', schema: resolutionSchema }, ...common },
});

export const createResponsibilityRoute = defineRoute({
  operationId: 'createResponsibilityRow',
  method: 'post',
  path: BASE,
  summary: 'Add a row',
  tags,
  idempotency: 'required',
  responses: {
    201: ok,
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    422: problem(
      'RESPONSIBILITY_SCOPE_TAKEN, REFERENCE_INVALID, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.',
    ),
    ...common,
  },
});

export const changeResponsibilityRoute = defineRoute({
  operationId: 'changeResponsibilityRow',
  method: 'patch',
  path: `${BASE}/{rowId}`,
  summary: 'Change who answers, or the note',
  tags,
  responses: {
    200: ok,
    409: problem('STALE_VERSION.'),
    422: problem('RESPONSIBILITY_ROW_RETIRED, REFERENCE_INVALID or MONEY_IN_TEXT.'),
    428: problem('PRECONDITION_REQUIRED.'),
    ...common,
  },
});

export const retireResponsibilityRoute = defineRoute({
  operationId: 'retireResponsibilityRow',
  method: 'post',
  path: `${BASE}/{rowId}/retire`,
  summary: 'Retire a row',
  tags,
  idempotency: 'required',
  responses: {
    200: ok,
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('STALE_VERSION or IDEMPOTENCY_IN_PROGRESS.'),
    422: problem('RESPONSIBILITY_ROW_RETIRED, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.'),
    428: problem('PRECONDITION_REQUIRED.'),
    ...common,
  },
});
