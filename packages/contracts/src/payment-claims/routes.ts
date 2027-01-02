import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  paymentClaimAmountSchema,
  paymentClaimDetailSchema,
  paymentClaimListSchema,
} from './schemas.js';

// `satisfies`, not an annotation: the clients type each answer from its own schema.
const problem = (description: string) =>
  ({
    description,
    schema: problemDetailsSchema,
    contentType: PROBLEM_CONTENT_TYPE,
  }) satisfies ResponseContract;

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the claim does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['payment-claims'];
const BASE = '/v1/projects/{projectId}/payment-claims';

export const listPaymentClaimsRoute = defineRoute({
  operationId: 'listPaymentClaims',
  method: 'get',
  path: BASE,
  summary: 'The payment claims the company may see: stages and dates, no amounts',
  tags,
  responses: {
    200: { description: 'The claims.', schema: paymentClaimListSchema },
    ...readProblems,
  },
});

export const createPaymentClaimRoute = defineRoute({
  operationId: 'createPaymentClaim',
  method: 'post',
  path: BASE,
  summary: 'The contractor records a claim of its own main contract',
  tags,
  responses: {
    201: { description: 'The claim.', schema: paymentClaimDetailSchema },
    ...writeProblems,
  },
});

export const getPaymentClaimRoute = defineRoute({
  operationId: 'getPaymentClaim',
  method: 'get',
  path: `${BASE}/{claimId}`,
  summary: 'One claim with its steps',
  tags,
  responses: {
    200: { description: 'The claim.', schema: paymentClaimDetailSchema },
    ...readProblems,
  },
});

export const takePaymentClaimStepRoute = defineRoute({
  operationId: 'takePaymentClaimStep',
  method: 'post',
  path: `${BASE}/{claimId}/steps`,
  summary: 'Take a step, or take the last one back (`If-Match`)',
  tags,
  responses: {
    200: { description: 'The claim after the step.', schema: paymentClaimDetailSchema },
    ...writeProblems,
  },
});

export const changePaymentClaimDueRoute = defineRoute({
  operationId: 'changePaymentClaimDue',
  method: 'put',
  path: `${BASE}/{claimId}/due-date`,
  summary: 'The contractor changes the due date, with a reason (`If-Match`)',
  tags,
  responses: {
    200: { description: 'The claim.', schema: paymentClaimDetailSchema },
    ...writeProblems,
  },
});

export const getPaymentClaimAmountRoute = defineRoute({
  operationId: 'getPaymentClaimAmount',
  method: 'get',
  path: `${BASE}/{claimId}/amount`,
  summary: 'The claimed amount, to the contractor that raised the claim only',
  tags,
  responses: {
    200: { description: 'The amount.', schema: paymentClaimAmountSchema },
    ...readProblems,
  },
});

export const putPaymentClaimAmountRoute = defineRoute({
  operationId: 'putPaymentClaimAmount',
  method: 'put',
  path: `${BASE}/{claimId}/amount`,
  summary: 'Record or change the claimed amount (`If-Match` once it exists); the claimant only',
  tags,
  responses: {
    204: { description: 'Stored. Nothing is repeated back.', schema: z.never() },
    ...writeProblems,
  },
});

export const PAYMENT_CLAIM_ROUTES = [
  listPaymentClaimsRoute,
  createPaymentClaimRoute,
  getPaymentClaimRoute,
  takePaymentClaimStepRoute,
  changePaymentClaimDueRoute,
  getPaymentClaimAmountRoute,
  putPaymentClaimAmountRoute,
] as const;
