import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  bondDetailSchema,
  bondListSchema,
  bondValueSchema,
  policyDetailSchema,
  policyListSchema,
  policyValueSchema,
} from './schemas.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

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

const PROJECT = '/v1/projects/{projectId}';
const stored = {
  204: { description: 'Stored. Nothing is repeated back.', schema: z.never() },
  ...writeProblems,
};

const tags = ['securities'];

export const listBondsRoute = defineRoute({
  operationId: 'listBonds',
  method: 'get',
  path: `${PROJECT}/bonds`,
  summary: 'The bonds of the caller’s contracts, the nearest expiry first; no amount',
  tags,
  responses: { 200: { description: 'The bonds.', schema: bondListSchema }, ...readProblems },
});

export const createBondRoute = defineRoute({
  operationId: 'createBond',
  method: 'post',
  path: `${PROJECT}/bonds`,
  summary: 'Record a bond under a contract; by one of its contracting parties',
  tags,
  responses: { 201: { description: 'The bond.', schema: bondDetailSchema }, ...writeProblems },
});

const bondChanged = {
  200: { description: 'The bond.', schema: bondDetailSchema },
  ...writeProblems,
};

export const getBondRoute = defineRoute({
  operationId: 'getBond',
  method: 'get',
  path: `${PROJECT}/bonds/{bondId}`,
  summary: 'One bond; no amount',
  tags,
  responses: { 200: { description: 'The bond.', schema: bondDetailSchema }, ...readProblems },
});

export const extendBondRoute = defineRoute({
  operationId: 'extendBond',
  method: 'post',
  path: `${PROJECT}/bonds/{bondId}/extensions`,
  summary: 'Move the expiry later, saying why (`If-Match`)',
  tags,
  responses: bondChanged,
});

export const endBondRoute = defineRoute({
  operationId: 'endBond',
  method: 'post',
  path: `${PROJECT}/bonds/{bondId}/end`,
  summary: 'Record that the bond was released, called or cancelled (`If-Match`)',
  tags,
  responses: bondChanged,
});

export const getBondValueRoute = defineRoute({
  operationId: 'getBondValue',
  method: 'get',
  path: `${PROJECT}/bonds/{bondId}/value`,
  summary: 'Value and number, to the contracting parties only; audited',
  tags,
  responses: { 200: { description: 'The value.', schema: bondValueSchema }, ...readProblems },
});

export const putBondValueRoute = defineRoute({
  operationId: 'putBondValue',
  method: 'put',
  path: `${PROJECT}/bonds/{bondId}/value`,
  summary: 'Record or change the value (`If-Match` once it exists)',
  tags,
  responses: stored,
});

export const listPoliciesRoute = defineRoute({
  operationId: 'listInsurancePolicies',
  method: 'get',
  path: `${PROJECT}/insurance-policies`,
  summary: 'The policies of the caller’s contracts, the nearest expiry first; no amount',
  tags,
  responses: { 200: { description: 'The policies.', schema: policyListSchema }, ...readProblems },
});

export const createPolicyRoute = defineRoute({
  operationId: 'createInsurancePolicy',
  method: 'post',
  path: `${PROJECT}/insurance-policies`,
  summary: 'Record a policy under a contract; by one of its contracting parties',
  tags,
  responses: { 201: { description: 'The policy.', schema: policyDetailSchema }, ...writeProblems },
});

const policyChanged = {
  200: { description: 'The policy.', schema: policyDetailSchema },
  ...writeProblems,
};

export const getPolicyRoute = defineRoute({
  operationId: 'getInsurancePolicy',
  method: 'get',
  path: `${PROJECT}/insurance-policies/{policyId}`,
  summary: 'One policy; no amount',
  tags,
  responses: { 200: { description: 'The policy.', schema: policyDetailSchema }, ...readProblems },
});

export const extendPolicyRoute = defineRoute({
  operationId: 'extendInsurancePolicy',
  method: 'post',
  path: `${PROJECT}/insurance-policies/{policyId}/extensions`,
  summary: 'Move the expiry later, saying why (`If-Match`)',
  tags,
  responses: policyChanged,
});

export const endPolicyRoute = defineRoute({
  operationId: 'endInsurancePolicy',
  method: 'post',
  path: `${PROJECT}/insurance-policies/{policyId}/end`,
  summary: 'Record that the policy was released, called or cancelled (`If-Match`)',
  tags,
  responses: policyChanged,
});

export const getPolicyValueRoute = defineRoute({
  operationId: 'getInsurancePolicyValue',
  method: 'get',
  path: `${PROJECT}/insurance-policies/{policyId}/value`,
  summary: 'Number, limit, deductible and premium, to the contracting parties only; audited',
  tags,
  responses: { 200: { description: 'The value.', schema: policyValueSchema }, ...readProblems },
});

export const putPolicyValueRoute = defineRoute({
  operationId: 'putInsurancePolicyValue',
  method: 'put',
  path: `${PROJECT}/insurance-policies/{policyId}/value`,
  summary: 'Record or change the amounts (`If-Match` once they exist)',
  tags,
  responses: stored,
});

export const SECURITIES_ROUTES = [
  listBondsRoute,
  createBondRoute,
  getBondRoute,
  extendBondRoute,
  endBondRoute,
  getBondValueRoute,
  putBondValueRoute,
  listPoliciesRoute,
  createPolicyRoute,
  getPolicyRoute,
  extendPolicyRoute,
  endPolicyRoute,
  getPolicyValueRoute,
  putPolicyValueRoute,
] as const;
