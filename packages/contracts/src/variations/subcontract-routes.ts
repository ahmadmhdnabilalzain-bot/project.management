import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  subcontractVariationDetailSchema,
  subcontractVariationListSchema,
  subcontractVariationSchema,
} from './subcontract-schemas.js';

const problem = (description: string) =>
  ({
    description,
    schema: problemDetailsSchema,
    contentType: PROBLEM_CONTENT_TYPE,
  }) satisfies ResponseContract;

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the record does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['variations'];
const BASE = '/v1/projects/{projectId}/contracts/{contractId}/subcontract-variations';
const ONE = `${BASE}/{subcontractVariationId}`;
const detail = { description: 'The subcontract variation.', schema: subcontractVariationSchema };
const opened = {
  description: 'The subcontract variation.',
  schema: subcontractVariationDetailSchema,
};

export const listSubcontractVariationsRoute = defineRoute({
  operationId: 'listSubcontractVariations',
  method: 'get',
  path: BASE,
  summary: 'The variations of one subcontract, for its parties alone',
  tags,
  responses: {
    200: { description: 'One page.', schema: subcontractVariationListSchema },
    ...readProblems,
  },
});

export const getSubcontractVariationRoute = defineRoute({
  operationId: 'getSubcontractVariation',
  method: 'get',
  path: ONE,
  summary: 'One subcontract variation',
  tags,
  responses: { 200: opened, ...readProblems },
});

export const createSubcontractVariationRoute = defineRoute({
  operationId: 'createSubcontractVariation',
  method: 'post',
  path: BASE,
  summary: 'The main contractor records a variation of a subcontract',
  tags,
  responses: { 201: detail, ...writeProblems },
});

export const editSubcontractVariationRoute = defineRoute({
  operationId: 'editSubcontractVariation',
  method: 'patch',
  path: ONE,
  summary: 'The main contractor changes a draft (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const withdrawSubcontractVariationRoute = defineRoute({
  operationId: 'withdrawSubcontractVariation',
  method: 'post',
  path: `${ONE}/withdraw`,
  summary: 'The main contractor gives a variation up; its assessment ends (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const submitSubcontractVariationRoute = defineRoute({
  operationId: 'submitSubcontractVariation',
  method: 'post',
  path: `${ONE}/submit`,
  summary: 'The main contractor sends a draft or a returned variation to assessment (`If-Match`)',
  tags,
  responses: { 200: opened, ...writeProblems },
});

export const recallSubcontractVariationRoute = defineRoute({
  operationId: 'recallSubcontractVariation',
  method: 'post',
  path: `${ONE}/recall`,
  summary: 'Back to a draft while nobody has decided on it (`If-Match`)',
  tags,
  responses: { 200: opened, ...writeProblems },
});

/** Every route of the record, for the published document. */
export const SUBCONTRACT_VARIATION_ROUTES = [
  listSubcontractVariationsRoute,
  getSubcontractVariationRoute,
  createSubcontractVariationRoute,
  editSubcontractVariationRoute,
  withdrawSubcontractVariationRoute,
  submitSubcontractVariationRoute,
  recallSubcontractVariationRoute,
] as const;
