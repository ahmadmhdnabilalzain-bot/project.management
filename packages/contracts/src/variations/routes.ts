import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  approvalPolicySchema,
  variationCostEntryListSchema,
  variationDetailSchema,
  variationListSchema,
  variationPriceSchema,
} from './schemas.js';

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

const priceProblems = {
  ...readProblems,
  403: problem('`CONTRACT_VALUE_NOT_SHOWN`: prices of this contract are not shown to the caller.'),
};

const tags = ['variations'];
const PROJECT = '/v1/projects/{projectId}';
const BASE = `${PROJECT}/variations`;
const ONE = `${BASE}/{variationId}`;
const CONTRACT = `${PROJECT}/contracts/{contractId}`;
const PRICE = `${CONTRACT}/variations/{variationId}/commercial`;

const detail = { description: 'The variation.', schema: variationDetailSchema };

export const listVariationsRoute = defineRoute({
  operationId: 'listVariations',
  method: 'get',
  path: BASE,
  summary: 'The variation register: the same rows for every party, no amounts',
  tags,
  responses: {
    200: { description: 'One page.', schema: variationListSchema },
    ...readProblems,
  },
});

export const getVariationRoute = defineRoute({
  operationId: 'getVariation',
  method: 'get',
  path: ONE,
  summary: 'One variation, no amounts',
  tags,
  responses: { 200: detail, ...readProblems },
});

export const createVariationRoute = defineRoute({
  operationId: 'createVariation',
  method: 'post',
  path: BASE,
  summary: 'The contractor drafts a variation of its main contract',
  tags,
  responses: { 201: detail, ...writeProblems },
});

export const editVariationRoute = defineRoute({
  operationId: 'editVariation',
  method: 'patch',
  path: ONE,
  summary: 'The contractor changes a variation it has not submitted (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const serveEarlyWarningRoute = defineRoute({
  operationId: 'serveVariationEarlyWarning',
  method: 'post',
  path: `${ONE}/serve-early-warning`,
  summary: 'Record that the early warning was served (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const submitVariationRoute = defineRoute({
  operationId: 'submitVariation',
  method: 'post',
  path: `${ONE}/submit`,
  summary: 'Number the variation and send it for approval (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const recallVariationRoute = defineRoute({
  operationId: 'recallVariation',
  method: 'post',
  path: `${ONE}/recall`,
  summary: 'Take a variation back before anyone has decided on it (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const withdrawVariationRoute = defineRoute({
  operationId: 'withdrawVariation',
  method: 'post',
  path: `${ONE}/withdraw`,
  summary: 'The contractor withdraws its variation (`If-Match`)',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const getVariationPriceRoute = defineRoute({
  operationId: 'getVariationPrice',
  method: 'get',
  path: PRICE,
  summary: 'The price of a variation, for the two contracting parties',
  tags,
  responses: {
    200: { description: 'The price.', schema: variationPriceSchema },
    ...priceProblems,
  },
});

export const putVariationPriceRoute = defineRoute({
  operationId: 'putVariationPrice',
  method: 'put',
  path: PRICE,
  summary: 'The contractor records its price (`If-Match` once there is one)',
  tags,
  responses: {
    200: { description: 'The price.', schema: variationPriceSchema },
    ...writeProblems,
  },
});

export const listVariationCostEntriesRoute = defineRoute({
  operationId: 'listVariationCostEntries',
  method: 'get',
  path: `${CONTRACT}/variations/{variationId}/cost-entries`,
  summary: 'Every figure that was submitted, oldest first, for the two contracting parties',
  tags,
  responses: {
    200: { description: 'The entries.', schema: variationCostEntryListSchema },
    ...priceProblems,
  },
});

export const getApprovalPolicyRoute = defineRoute({
  operationId: 'getApprovalPolicy',
  method: 'get',
  path: `${CONTRACT}/approval-policy`,
  summary: 'When the owner has to approve under this contract, for the two contracting parties',
  tags,
  responses: {
    200: { description: 'The policy.', schema: approvalPolicySchema },
    ...priceProblems,
  },
});

export const putApprovalPolicyRoute = defineRoute({
  operationId: 'putApprovalPolicy',
  method: 'put',
  path: `${CONTRACT}/approval-policy`,
  summary: 'The employer sets the policy (`If-Match` once there is one)',
  tags,
  responses: {
    200: { description: 'The policy.', schema: approvalPolicySchema },
    ...writeProblems,
  },
});

/** Every route of the module, for the published document. */
export const VARIATION_ROUTES = [
  listVariationsRoute,
  getVariationRoute,
  createVariationRoute,
  editVariationRoute,
  serveEarlyWarningRoute,
  submitVariationRoute,
  recallVariationRoute,
  withdrawVariationRoute,
  getVariationPriceRoute,
  putVariationPriceRoute,
  listVariationCostEntriesRoute,
  getApprovalPolicyRoute,
  putApprovalPolicyRoute,
] as const;
