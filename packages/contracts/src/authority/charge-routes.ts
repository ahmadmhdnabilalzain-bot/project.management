import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  authorityChargeInputSchema,
  authorityChargeListSchema,
  authorityChargeSchema,
} from './charges.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const OF_VISIT = '/v1/projects/{projectId}/authority-inspections/{inspectionId}/charges';
const tags = ['authority-approvals'];

export const listAuthorityChargesRoute = defineRoute({
  operationId: 'listAuthorityCharges',
  method: 'get',
  path: OF_VISIT,
  summary: 'The fees the caller’s company paid for a visit',
  tags,
  responses: {
    200: { description: 'The company’s own charges', schema: authorityChargeListSchema },
    403: problem('Not allowed to read fees'),
    404: problem('No such visit'),
  },
});

export const recordAuthorityChargeRoute = defineRoute({
  operationId: 'recordAuthorityCharge',
  method: 'put',
  path: `${OF_VISIT}/{chargeKind}`,
  summary: 'Type, or correct, a fee the caller’s company paid, from its receipt',
  tags,
  request: { body: authorityChargeInputSchema },
  responses: {
    200: { description: 'The charge', schema: authorityChargeSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
    404: problem('No such visit'),
    409: problem('Changed since it was read'),
    422: problem('The receipt number is already on another charge'),
    428: problem('A fee is on record and `If-Match` is missing'),
  },
});
