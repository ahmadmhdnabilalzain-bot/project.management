import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { eotClaimDetailSchema, eotClaimListSchema } from './eot-schemas.js';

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

const tags = ['extension of time'];
const BASE = '/v1/projects/{projectId}/eot-claims';
const ONE = `${BASE}/{eotClaimId}`;
const detail = { description: 'The claim.', schema: eotClaimDetailSchema };

export const listEotClaimsRoute = defineRoute({
  operationId: 'listEotClaims',
  method: 'get',
  path: BASE,
  summary: 'Extension of time claims: the same rows for every party, days and no amounts',
  tags,
  responses: { 200: { description: 'One page.', schema: eotClaimListSchema }, ...readProblems },
});

export const getEotClaimRoute = defineRoute({
  operationId: 'getEotClaim',
  method: 'get',
  path: ONE,
  summary: 'One extension of time claim',
  tags,
  responses: { 200: detail, ...readProblems },
});

export const createEotClaimRoute = defineRoute({
  operationId: 'createEotClaim',
  method: 'post',
  path: BASE,
  summary: 'The contractor drafts a claim for time under its main contract',
  tags,
  responses: { 201: detail, ...writeProblems },
});

export const editEotClaimRoute = defineRoute({
  operationId: 'editEotClaim',
  method: 'patch',
  path: ONE,
  summary: 'The contractor changes a claim or records its notice (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const linkEotVariationRoute = defineRoute({
  operationId: 'linkEotVariation',
  method: 'post',
  path: `${ONE}/variation-links`,
  summary: 'Name a variation the claim rests on (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const submitEotClaimRoute = defineRoute({
  operationId: 'submitEotClaim',
  method: 'post',
  path: `${ONE}/submit`,
  summary: 'Number the claim and send it to the other parties (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const withdrawEotClaimRoute = defineRoute({
  operationId: 'withdrawEotClaim',
  method: 'post',
  path: `${ONE}/withdraw`,
  summary: 'The contractor withdraws its claim (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const determineEotClaimRoute = defineRoute({
  operationId: 'determineEotClaim',
  method: 'put',
  path: `${ONE}/determination`,
  summary: 'The consultant states the days it determines, then approves its step (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

/** Every route of the record, for the published document. */
export const EOT_ROUTES = [
  listEotClaimsRoute,
  getEotClaimRoute,
  createEotClaimRoute,
  editEotClaimRoute,
  linkEotVariationRoute,
  submitEotClaimRoute,
  withdrawEotClaimRoute,
  determineEotClaimRoute,
] as const;
