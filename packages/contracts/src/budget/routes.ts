import { z } from 'zod';
import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { budgetSchema, createdCostCodeSchema } from './schemas.js';

// Not annotated as `ResponseContract`: that would widen every route's answer to `unknown` for a client.
const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const readProblems = {
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the cost code does not exist for the caller.'),
};

const writeProblems = {
  400: problem('Bad body, `If-Match` or `Idempotency-Key`.'),
  ...readProblems,
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the change; see `code`.'),
};

const tags = ['budget'];
const BASE = '/v1/projects/{projectId}/budget';
const ONE = `${BASE}/cost-codes/{codeId}`;

const stored = {
  204: { description: 'Stored. Nothing is repeated back.', schema: z.never() },
  ...writeProblems,
};

export const getBudgetRoute = defineRoute({
  operationId: 'getBudget',
  method: 'get',
  path: BASE,
  summary: 'The caller’s company’s own cost codes, budget and committed cost; nobody else’s',
  tags,
  responses: { 200: { description: 'The budget.', schema: budgetSchema }, ...readProblems },
});

export const createCostCodeRoute = defineRoute({
  operationId: 'createCostCode',
  method: 'post',
  path: `${BASE}/cost-codes`,
  summary: 'Record a cost code of the caller’s company with its budget',
  tags,
  responses: {
    201: { description: 'The code.', schema: createdCostCodeSchema },
    ...writeProblems,
  },
});

export const updateCostCodeRoute = defineRoute({
  operationId: 'updateCostCode',
  method: 'put',
  path: ONE,
  summary: 'Change a cost code, its budget or its forecast (`If-Match`)',
  tags,
  responses: stored,
});

export const putCommitmentsRoute = defineRoute({
  operationId: 'putCommitments',
  method: 'put',
  path: `${ONE}/commitments`,
  summary: 'Say which contracts are committed on a cost code, and how much (`If-Match`)',
  tags,
  responses: stored,
});

export const BUDGET_ROUTES = [
  getBudgetRoute,
  createCostCodeRoute,
  updateCostCodeRoute,
  putCommitmentsRoute,
] as const;
