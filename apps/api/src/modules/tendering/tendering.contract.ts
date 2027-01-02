import { defineRoute, PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '@pm/contracts';
import { z } from 'zod';
import {
  CONTRACT_FORMS,
  ENVELOPE_MODES,
  EVALUATION_METHODS,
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

const instant = z.iso.datetime().transform((value) => new Date(value));
const weight = z.number().int().min(0).max(100);
const days = z.number().int().min(1).max(3650);

export const changeTenderRequestSchema = z
  .strictObject({
    titleEn: title.nullable().optional(),
    titleAr: title.nullable().optional(),
    scopeLabel: scopeLabel.nullable().optional(),
    envelopeMode: z.enum(ENVELOPE_MODES).optional(),
    evaluationMethod: z.enum(EVALUATION_METHODS).optional(),
    weightTechnicalPct: weight.nullable().optional(),
    weightCommercialPct: weight.nullable().optional(),
    clarificationDeadline: instant.nullable().optional(),
    bidDeadline: instant.nullable().optional(),
    bidValidityDays: days.nullable().optional(),
    bidSecurityRequired: z.boolean().optional(),
    bidSecurityPct: z.number().min(0.01).max(100).multipleOf(0.01).nullable().optional(),
    bidSecurityValidityDays: days.nullable().optional(),
    minBidders: z.number().int().min(1).max(100).optional(),
    acknowledgementRequired: z.boolean().optional(),
    contractForm: z.enum(CONTRACT_FORMS).nullable().optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined), {
    error: 'nothing to change',
    path: ['titleEn'],
  })
  .refine(
    // The two weights travel together: both absent, both cleared, or two that make 100.
    ({ weightTechnicalPct: technical, weightCommercialPct: commercial }) =>
      technical === undefined
        ? commercial === undefined
        : technical === null
          ? commercial === null
          : typeof commercial === 'number' && technical + commercial === 100,
    { error: 'both weights, adding to 100', path: ['weightTechnicalPct'] },
  );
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
  ref: z.string().nullable(),
  issuedAt: z.iso.datetime().nullable(),
  envelopeMode: z.enum(ENVELOPE_MODES),
  evaluationMethod: z.enum(EVALUATION_METHODS),
  weightTechnicalPct: z.number().int().nullable(),
  weightCommercialPct: z.number().int().nullable(),
  clarificationDeadline: z.iso.datetime().nullable(),
  bidDeadline: z.iso.datetime().nullable(),
  bidValidityDays: z.number().int().nullable(),
  bidSecurityRequired: z.boolean(),
  bidSecurityPct: z.number().nullable(),
  bidSecurityValidityDays: z.number().int().nullable(),
  minBidders: z.number().int(),
  acknowledgementRequired: z.boolean(),
  contractForm: z.enum(CONTRACT_FORMS).nullable(),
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

export const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
export const common = {
  401: problem('Not signed in.'),
  403: problem('Not permitted.'),
  404: problem('Not found, or a tender the caller is not on.'),
};
export const BASE = '/v1/projects/{projectId}/tenders';
export const tags = ['tendering'];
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
  summary: 'Change the titles, the scope or the settings of a draft',
  tags,
  responses: {
    200: ok,
    409: problem('STALE_VERSION.'),
    422: problem('STAGE_GATE_CLOSED or MONEY_IN_TEXT.'),
    428: problem('PRECONDITION_REQUIRED.'),
    ...common,
  },
});
