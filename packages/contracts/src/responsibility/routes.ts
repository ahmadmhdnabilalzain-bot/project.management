import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { RESPONSIBILITY_KINDS, RESPONSIBILITY_STATUSES } from './constants.js';

const MAX_LIST_LIMIT = 100;
const DEFAULT_LIST_LIMIT = 50;
/** The same bound as the CHECK constraints on `note` and `retired_reason`. */
const MAX_NOTE = 280;

export const responsibilityIdSchema = z.uuid();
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

export const responsibilityDirectoryQuerySchema = z.strictObject({
  /** Part of the code or a name of a place. Only an editor is offered places to choose. */
  placeSearch: z.string().trim().min(1).max(80).optional(),
});
export type ResponsibilityDirectoryQuery = z.infer<typeof responsibilityDirectoryQuerySchema>;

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
  /** Why a retired row was retired; `null` while it is in use. */
  retiredReason: z.string().nullable(),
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

const name = {
  nameEn: z.string(),
  nameAr: z.string().nullable(),
};
const codedName = { id: z.uuid(), code: z.string(), ...name };

/** The names behind the ids of the matrix, and what an editor can choose from. */
export const responsibilityDirectorySchema = z.object({
  me: z.object({
    /** The company the caller acts for on this project. */
    organisationId: z.uuid(),
    /** Sees every row; any other company sees only the rows that name it. */
    oversees: z.boolean(),
    /** May add, change and retire rows. The server decides again on each write. */
    mayEdit: z.boolean(),
  }),
  /** Appointments an editor may choose, and those on rows the caller sees. */
  companies: z.array(
    z.object({
      participantId: z.uuid(),
      organisationId: z.uuid(),
      partyType: z.string(),
      ...name,
      /** An editor may name it on a row today. */
      canBeNamed: z.boolean(),
    }),
  ),
  trades: z.array(z.object({ ...codedName, canBeChosen: z.boolean() })),
  packages: z.array(z.object({ ...codedName, canBeChosen: z.boolean() })),
  locations: z.array(
    z.object({ ...codedName, parentId: z.uuid().nullable(), canBeChosen: z.boolean() }),
  ),
  /** The project holds more packages or places than are listed here. */
  truncated: z.boolean(),
  /** More places match than are listed: an editor finds the others with `placeSearch`. */
  placesTruncated: z.boolean(),
});
export type ResponsibilityDirectory = z.infer<typeof responsibilityDirectorySchema>;

export const getResponsibilityDirectoryRoute = defineRoute({
  operationId: 'getResponsibilityDirectory',
  method: 'get',
  path: `${BASE}/directory`,
  summary: 'The names behind the matrix and what can be chosen',
  tags,
  responses: {
    200: { description: 'The names.', schema: responsibilityDirectorySchema },
    ...common,
  },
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

export const RESPONSIBILITY_ROUTES = [
  listResponsibilityRoute,
  resolveResponsibilityRoute,
  getResponsibilityDirectoryRoute,
  createResponsibilityRoute,
  changeResponsibilityRoute,
  retireResponsibilityRoute,
] as const;
