import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import {
  OWNER_TENDER_KINDS,
  TENDER_KINDS,
  TENDER_STATUSES,
} from '../../platform/database/schema/index.js';

export const MAX_LIST_LIMIT = 100;
export const DEFAULT_LIST_LIMIT = 50;
/** The same bounds as the CHECK constraints of `tenders`. */
const MAX_TITLE = 200;
const MAX_SCOPE_LABEL = 80;

export const idParamSchema = z.uuid();
const title = z.string().trim().min(1).max(MAX_TITLE);
const scopeLabel = z.string().trim().min(1).max(MAX_SCOPE_LABEL);

const words = {
  titleEn: title.optional(),
  titleAr: title.optional(),
  scopeLabel: scopeLabel.optional(),
};

/** A subcontract tender sits under a main contract; an owner tender names its employer. */
export const createTenderRequestSchema = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('subcontract'), parentContractId: z.uuid(), ...words }),
    z.strictObject({
      kind: z.enum(OWNER_TENDER_KINDS),
      employerParticipantId: z.uuid(),
      ...words,
    }),
  ])
  .refine((body) => body.titleEn !== undefined || body.titleAr !== undefined, {
    error: 'a title in English or Arabic',
    path: ['titleEn'],
  });
export type CreateTenderRequest = z.infer<typeof createTenderRequestSchema>;

export const changeTenderRequestSchema = z
  .strictObject({
    titleEn: title.nullable().optional(),
    titleAr: title.nullable().optional(),
    scopeLabel: scopeLabel.nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'nothing to change',
    path: ['titleEn'],
  });
export type ChangeTenderRequest = z.infer<typeof changeTenderRequestSchema>;

export const listTendersQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
});
export type ListTendersQuery = z.infer<typeof listTendersQuerySchema>;

export const tenderSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  kind: z.enum(TENDER_KINDS),
  parentContractId: z.uuid().nullable(),
  titleEn: z.string().nullable(),
  titleAr: z.string().nullable(),
  scopeLabel: z.string().nullable(),
  status: z.enum(TENDER_STATUSES),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  rowVersion: z.number().int(),
});
export type TenderResponse = z.infer<typeof tenderSchema>;

export const tenderListSchema = z.object({
  data: z.array(tenderSchema),
  page: z.object({ limit: z.number().int(), nextCursor: z.string().nullable() }),
});
export type TenderListResponse = z.infer<typeof tenderListSchema>;

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const common = {
  401: problem('Not signed in.'),
  403: problem('Not permitted.'),
  404: problem('Not found, or a tender the caller is not on.'),
};
const BASE = '/v1/projects/{projectId}/tenders';
const tags = ['tendering'];
const ok = { description: 'The tender.', schema: tenderSchema };

export const listTendersRoute = defineRoute({
  operationId: 'listTenders',
  method: 'get',
  path: BASE,
  summary: 'The tenders the caller is on',
  tags,
  responses: { 200: { description: 'A page.', schema: tenderListSchema }, ...common },
});

export const getTenderRoute = defineRoute({
  operationId: 'getTender',
  method: 'get',
  path: `${BASE}/{tenderId}`,
  summary: 'One tender',
  tags,
  responses: { 200: ok, ...common },
});

export const createTenderRoute = defineRoute({
  operationId: 'createTender',
  method: 'post',
  path: BASE,
  summary: 'Draft a tender',
  tags,
  idempotency: 'required',
  responses: {
    201: ok,
    400: problem('IDEMPOTENCY_KEY_REQUIRED or IDEMPOTENCY_KEY_INVALID.'),
    409: problem('IDEMPOTENCY_IN_PROGRESS.'),
    422: problem('STAGE_GATE_CLOSED, REFERENCE_INVALID, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.'),
    ...common,
  },
});

export const changeTenderRoute = defineRoute({
  operationId: 'changeTender',
  method: 'patch',
  path: `${BASE}/{tenderId}`,
  summary: 'Change the titles or the scope of a draft',
  tags,
  responses: {
    200: ok,
    409: problem('STALE_VERSION.'),
    422: problem('STAGE_GATE_CLOSED or MONEY_IN_TEXT.'),
    428: problem('PRECONDITION_REQUIRED.'),
    ...common,
  },
});
