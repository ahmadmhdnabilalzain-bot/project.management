import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  deviationCostSchema,
  deviationDetailSchema,
  deviationListSchema,
} from './deviation-schemas.js';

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

const costProblems = {
  ...readProblems,
  403: problem('`CONTRACT_VALUE_NOT_SHOWN`: prices of this contract are not shown to the caller.'),
};

const tags = ['deviations'];
const PROJECT = '/v1/projects/{projectId}';
const BASE = `${PROJECT}/deviations`;
const ONE = `${BASE}/{deviationId}`;
const COST = `${PROJECT}/contracts/{contractId}/deviations/{deviationId}/commercial`;

const detail = { description: 'The deviation.', schema: deviationDetailSchema };
const cost = { description: 'The cost effect.', schema: deviationCostSchema };

export const listDeviationsRoute = defineRoute({
  operationId: 'listDeviations',
  method: 'get',
  path: BASE,
  summary: 'The deviation register: the same rows for every party, no amounts',
  tags,
  responses: { 200: { description: 'One page.', schema: deviationListSchema }, ...readProblems },
});

export const getDeviationRoute = defineRoute({
  operationId: 'getDeviation',
  method: 'get',
  path: ONE,
  summary: 'One deviation, no amounts',
  tags,
  responses: { 200: detail, ...readProblems },
});

export const createDeviationRoute = defineRoute({
  operationId: 'createDeviation',
  method: 'post',
  path: BASE,
  summary: 'A party records a departure from the specification',
  tags,
  responses: { 201: detail, ...writeProblems },
});

export const editDeviationRoute = defineRoute({
  operationId: 'editDeviation',
  method: 'patch',
  path: ONE,
  summary: 'The raiser changes its finding before it is assessed',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const withdrawDeviationRoute = defineRoute({
  operationId: 'withdrawDeviation',
  method: 'post',
  path: `${ONE}/withdraw`,
  summary: 'The raiser takes back a mistaken finding',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const supersedeDeviationRoute = defineRoute({
  operationId: 'supersedeDeviation',
  method: 'post',
  path: `${ONE}/supersede`,
  summary: 'The consultant marks a duplicate',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const startDeviationAssessmentRoute = defineRoute({
  operationId: 'startDeviationAssessment',
  method: 'post',
  path: `${ONE}/start-assessment`,
  summary: 'A consultant of the contract starts the assessment and with it the approval chain',
  tags,
  responses: { 200: detail, ...writeProblems },
});

export const getDeviationCostRoute = defineRoute({
  operationId: 'getDeviationCost',
  method: 'get',
  path: COST,
  summary: 'The cost effect, for the two contracting parties alone',
  tags,
  responses: { 200: cost, ...costProblems },
});

export const putDeviationCostRoute = defineRoute({
  operationId: 'putDeviationCost',
  method: 'put',
  path: COST,
  summary: 'The contractor states the cost effect, until the assessment starts',
  tags,
  responses: {
    200: cost,
    ...writeProblems,
    403: costProblems[403],
  },
});

export const DEVIATION_ROUTES = [
  listDeviationsRoute,
  getDeviationRoute,
  createDeviationRoute,
  editDeviationRoute,
  withdrawDeviationRoute,
  supersedeDeviationRoute,
  startDeviationAssessmentRoute,
  getDeviationCostRoute,
  putDeviationCostRoute,
] as const;
