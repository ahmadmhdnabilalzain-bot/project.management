import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  authorityPenaltyAmountInputSchema,
  authorityPenaltyAmountSchema,
  authorityPenaltyCreateSchema,
  authorityPenaltyListSchema,
  authorityPenaltySchema,
  authorityPenaltyStatusChangeSchema,
} from './penalties.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const OF_VISIT = `${PROJECT}/authority-inspections/{inspectionId}/penalties`;
const ONE = `${PROJECT}/authority-penalties/{penaltyId}`;
const tags = ['authority-approvals'];
const hidden = problem('Missing, or not for this caller');
const refused = {
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};

export const listAuthorityPenaltiesRoute = defineRoute({
  operationId: 'listAuthorityPenalties',
  method: 'get',
  path: OF_VISIT,
  summary: 'Penalties recorded after a visit, without amounts',
  tags,
  responses: {
    200: { description: 'The penalties', schema: authorityPenaltyListSchema },
    404: hidden,
  },
});

export const createAuthorityPenaltyRoute = defineRoute({
  operationId: 'createAuthorityPenalty',
  method: 'post',
  path: OF_VISIT,
  summary: 'Record a penalty from its notice',
  tags,
  request: { body: authorityPenaltyCreateSchema },
  responses: { 201: { description: 'The penalty', schema: authorityPenaltySchema }, ...refused },
});

export const changeAuthorityPenaltyStatusRoute = defineRoute({
  operationId: 'changeAuthorityPenaltyStatus',
  method: 'post',
  path: `${ONE}/status`,
  summary: 'Say that a penalty is under appeal, resolved or rescinded',
  tags,
  request: { body: authorityPenaltyStatusChangeSchema },
  responses: { 200: { description: 'The penalty', schema: authorityPenaltySchema }, ...refused },
});

export const getAuthorityPenaltyAmountRoute = defineRoute({
  operationId: 'getAuthorityPenaltyAmount',
  method: 'get',
  path: `${ONE}/amount`,
  summary: 'The amount, for the parties it is granted to',
  tags,
  responses: {
    200: { description: 'The amount', schema: authorityPenaltyAmountSchema },
    404: hidden,
  },
});

export const recordAuthorityPenaltyAmountRoute = defineRoute({
  operationId: 'recordAuthorityPenaltyAmount',
  method: 'put',
  path: `${ONE}/amount`,
  summary: 'Type the amount of a penalty from its notice or receipt',
  tags,
  request: { body: authorityPenaltyAmountInputSchema },
  responses: {
    200: { description: 'The amount', schema: authorityPenaltyAmountSchema },
    ...refused,
  },
});
