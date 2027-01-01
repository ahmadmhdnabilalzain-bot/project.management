import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, } from '../route-contract.js';
import { riskCostSchema, riskDetailSchema, riskListSchema } from './schemas.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the risk does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['risks'];
const BASE = '/v1/projects/{projectId}/risks';
const ONE = `${BASE}/{riskId}`;

const changed = {
  200: { description: 'The risk.', schema: riskDetailSchema },
  ...writeProblems,
};

export const listRisksRoute = defineRoute({
  operationId: 'listRisks',
  method: 'get',
  path: BASE,
  summary: 'The risks of the caller’s company and those shared with it, highest score first',
  tags,
  responses: { 200: { description: 'The risks.', schema: riskListSchema }, ...readProblems },
});

export const createRiskRoute = defineRoute({
  operationId: 'createRisk',
  method: 'post',
  path: BASE,
  summary: 'Record a risk of the caller’s company; it is private until shared',
  tags,
  responses: { 201: { description: 'The risk.', schema: riskDetailSchema }, ...writeProblems },
});

export const getRiskRoute = defineRoute({
  operationId: 'getRisk',
  method: 'get',
  path: ONE,
  summary: 'One risk',
  tags,
  responses: { 200: { description: 'The risk.', schema: riskDetailSchema }, ...readProblems },
});

export const updateRiskRoute = defineRoute({
  operationId: 'updateRisk',
  method: 'put',
  path: ONE,
  summary: 'Change a risk of the caller’s company (`If-Match`)',
  tags,
  responses: changed,
});

export const closeRiskRoute = defineRoute({
  operationId: 'closeRisk',
  method: 'post',
  path: `${ONE}/close`,
  summary: 'Close a risk, saying why (`If-Match`)',
  tags,
  responses: changed,
});

export const reopenRiskRoute = defineRoute({
  operationId: 'reopenRisk',
  method: 'post',
  path: `${ONE}/reopen`,
  summary: 'Open a closed risk again (`If-Match`)',
  tags,
  responses: changed,
});

export const shareRiskRoute = defineRoute({
  operationId: 'shareRisk',
  method: 'put',
  path: `${ONE}/shares`,
  summary: 'Name the companies that may read the risk; its cost is never shown to them',
  tags,
  responses: changed,
});

export const getRiskCostRoute = defineRoute({
  operationId: 'getRiskCost',
  method: 'get',
  path: `${ONE}/cost`,
  summary: 'Cost impact and contingency, to the company that owns the risk only',
  tags,
  responses: { 200: { description: 'The cost.', schema: riskCostSchema }, ...readProblems },
});

export const putRiskCostRoute = defineRoute({
  operationId: 'putRiskCost',
  method: 'put',
  path: `${ONE}/cost`,
  summary: 'Record or change the cost (`If-Match` once it exists); the owner only',
  tags,
  responses: {
    204: { description: 'Stored. Nothing is repeated back.', schema: z.never() },
    ...writeProblems,
  },
});

export const RISK_ROUTES = [
  listRisksRoute,
  createRiskRoute,
  getRiskRoute,
  updateRiskRoute,
  closeRiskRoute,
  reopenRiskRoute,
  shareRiskRoute,
  getRiskCostRoute,
  putRiskCostRoute,
] as const;
