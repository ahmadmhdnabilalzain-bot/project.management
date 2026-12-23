import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import { orgChartSchema, orgChartWriteResultSchema } from './schemas.js';

const problem = (description: string): ResponseContract => ({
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
  ...readProblems,
  400: problem('Bad body or `Idempotency-Key`.'),
  409: problem('`STALE_VERSION`, or the same `Idempotency-Key` is still in progress.'),
  422: problem(
    'REFERENCE_INVALID, POSITION_HOLDER_CONFLICT, POSITION_HELD, MONEY_IN_TEXT or IDEMPOTENCY_KEY_REUSED.',
  ),
};
const changeProblems = { ...writeProblems, 428: problem('`If-Match` is missing.') };
const written = { description: 'The record.', schema: orgChartWriteResultSchema };
const tags = ['org-chart'];
const BASE = '/v1/projects/{projectId}';
const SEAT = `${BASE}/positions/{positionId}` as const;
const HOLDER = `${SEAT}/holders/{holderId}` as const;

export const getOrgChartRoute = defineRoute({
  operationId: 'getOrgChart',
  method: 'get',
  path: `${BASE}/org-chart`,
  summary: "The project's companies, their seats, who holds them and the gaps",
  tags,
  responses: { 200: { description: 'The chart.', schema: orgChartSchema }, ...readProblems },
});

export const createPositionRoute = defineRoute({
  operationId: 'createPosition',
  method: 'post',
  path: `${BASE}/positions`,
  summary: 'Add a seat for a company (Idempotency-Key required)',
  tags,
  responses: { 201: written, ...writeProblems },
});

export const updatePositionRoute = defineRoute({
  operationId: 'updatePosition',
  method: 'patch',
  path: SEAT,
  summary: "Change a seat's words (`If-Match`)",
  tags,
  responses: { 200: written, ...changeProblems },
});

export const removePositionRoute = defineRoute({
  operationId: 'removePosition',
  method: 'delete',
  path: SEAT,
  summary: 'Remove a seat that nobody holds (`If-Match`)',
  tags,
  responses: { 200: written, ...changeProblems },
});

export const createHolderRoute = defineRoute({
  operationId: 'createPositionHolder',
  method: 'post',
  path: `${SEAT}/holders`,
  summary: 'Put a person in a seat (Idempotency-Key required)',
  tags,
  responses: { 201: written, ...writeProblems },
});

export const updateHolderRoute = defineRoute({
  operationId: 'updatePositionHolder',
  method: 'patch',
  path: HOLDER,
  summary: "Change a holder's work contact, or end the holding (`If-Match`)",
  tags,
  responses: { 200: written, ...changeProblems },
});

export const removeHolderRoute = defineRoute({
  operationId: 'removePositionHolder',
  method: 'delete',
  path: HOLDER,
  summary: 'Remove a holder entered by mistake (`If-Match`)',
  tags,
  responses: { 200: written, ...changeProblems },
});
