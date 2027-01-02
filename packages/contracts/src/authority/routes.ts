import {
  listAuthorityPenaltiesRoute,
  createAuthorityPenaltyRoute,
  changeAuthorityPenaltyStatusRoute,
  getAuthorityPenaltyAmountRoute,
  recordAuthorityPenaltyAmountRoute,
} from './penalty-routes.js';
import { listCastingWindowsRoute, recordCastingRoute } from './casting-window-routes.js';
import { listAuthorityChargesRoute, recordAuthorityChargeRoute } from './charge-routes.js';
import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import {
  authorityDocumentRequestSchema,
  authorityDocumentSchema,
  authorityGateListSchema,
  authorityGateSchema,
  authorityRequirementPatchSchema,
  authorityProfileSaveSchema,
  authorityProfileViewSchema,
  authorityRefreshResultSchema,
  authorityRequirementListSchema,
  authorityRequirementSchema,
  authorityWaiverRequestSchema,
  listAuthorityRequirementsQuerySchema,
} from './requirements.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});
const PROJECT = '/v1/projects/{projectId}';
const ROWS = `${PROJECT}/authority-requirements`;
const ONE = `${ROWS}/{requirementId}`;
const tags = ['authority-approvals'];
const hidden = problem('Missing, or no such project for this caller');
const written = {
  200: { description: 'The requirement after the change', schema: authorityRequirementSchema },
  400: problem('Invalid request'),
  403: problem('Not allowed'),
  404: hidden,
  409: problem('Changed since it was read, or the same request is in progress'),
  422: problem('The state or a reference does not allow it'),
  428: problem('`If-Match` or `Idempotency-Key` is missing'),
};
const read = { 400: problem('Invalid query'), 403: problem('Not allowed'), 404: hidden };

export const getAuthorityProfileRoute = defineRoute({
  operationId: 'getAuthorityProfile',
  method: 'get',
  path: `${PROJECT}/authority-profile`,
  summary: 'The jurisdiction and project facts the requirements are derived from.',
  tags,
  responses: { 200: { description: 'The facts', schema: authorityProfileViewSchema }, ...read },
});

export const putAuthorityProfileRoute = defineRoute({
  operationId: 'putAuthorityProfile',
  method: 'put',
  path: `${PROJECT}/authority-profile`,
  summary: 'The host sets the jurisdiction and project facts. `If-Match` once they are set.',
  tags,
  request: { body: authorityProfileSaveSchema },
  responses: {
    200: { description: 'The facts', schema: authorityProfileViewSchema },
    400: problem('Invalid request'),
    403: problem('Not allowed'),
    404: hidden,
    409: problem('Changed since it was read'),
    422: problem('Not a jurisdiction or a fact the rules know'),
    428: problem('`If-Match` is missing on a change'),
  },
});

export const refreshAuthorityRequirementsRoute = defineRoute({
  operationId: 'refreshAuthorityRequirements',
  method: 'post',
  path: `${ROWS}/refresh`,
  summary: 'Derive the requirements from the rule pack. Safe to repeat.',
  tags,
  responses: {
    200: { description: 'What changed', schema: authorityRefreshResultSchema },
    403: problem('Not allowed'),
    404: hidden,
    422: problem('No jurisdiction is set'),
  },
});

export const listAuthorityRequirementsRoute = defineRoute({
  operationId: 'listAuthorityRequirements',
  method: 'get',
  path: ROWS,
  summary: 'The register of the project, with each item’s computed state.',
  tags,
  request: { query: listAuthorityRequirementsQuerySchema },
  responses: {
    200: { description: 'The requirements', schema: authorityRequirementListSchema },
    ...read,
  },
});

export const getAuthorityRequirementRoute = defineRoute({
  operationId: 'getAuthorityRequirement',
  method: 'get',
  path: ONE,
  summary: 'One requirement.',
  tags,
  responses: {
    200: { description: 'The requirement', schema: authorityRequirementSchema },
    ...read,
  },
});

export const listAuthorityDocumentsRoute = defineRoute({
  operationId: 'listAuthorityDocuments',
  method: 'get',
  path: `${ONE}/documents`,
  summary: 'Every file that answered the requirement, newest first.',
  tags,
  responses: {
    200: {
      description: 'The files',
      schema: z.object({ items: z.array(authorityDocumentSchema) }),
    },
    ...read,
  },
});

export const patchAuthorityRequirementRoute = defineRoute({
  operationId: 'patchAuthorityRequirement',
  method: 'patch',
  path: ONE,
  summary:
    'Names who obtains the item, or says whether it applies. One of the two, with `If-Match`.',
  tags,
  request: { body: authorityRequirementPatchSchema },
  responses: written,
});

export const uploadAuthorityDocumentRoute = defineRoute({
  operationId: 'uploadAuthorityDocument',
  method: 'post',
  path: `${ONE}/documents`,
  summary: 'Records the authority’s certificate for the item. The file is attached first.',
  tags,
  request: { body: authorityDocumentRequestSchema },
  responses: written,
});

export const acceptAuthorityDocumentRoute = defineRoute({
  operationId: 'acceptAuthorityDocument',
  method: 'post',
  path: `${ONE}/accept`,
  summary: 'The consultant accepts the current file of an item that needs it.',
  tags,
  responses: written,
});

export const requestAuthorityWaiverRoute = defineRoute({
  operationId: 'requestAuthorityWaiver',
  method: 'post',
  path: `${ONE}/request-waiver`,
  summary: 'Asks the developer to waive the item, with a reason.',
  tags,
  request: { body: authorityWaiverRequestSchema },
  responses: written,
});

export const listAuthorityGatesRoute = defineRoute({
  operationId: 'listAuthorityGates',
  method: 'get',
  path: `${PROJECT}/stage-gates`,
  summary: 'The four stage gates, judged now.',
  tags,
  responses: { 200: { description: 'The gates', schema: authorityGateListSchema }, ...read },
});

export const getAuthorityGateRoute = defineRoute({
  operationId: 'getAuthorityGate',
  method: 'get',
  path: `${PROJECT}/stage-gates/{gateKey}`,
  summary: 'One stage gate, judged now.',
  tags,
  responses: { 200: { description: 'The gate', schema: authorityGateSchema }, ...read },
});

/** Every route of the authority register, for the published document. */
export const AUTHORITY_ROUTES = [
  getAuthorityProfileRoute,
  putAuthorityProfileRoute,
  refreshAuthorityRequirementsRoute,
  listAuthorityRequirementsRoute,
  getAuthorityRequirementRoute,
  listAuthorityDocumentsRoute,
  patchAuthorityRequirementRoute,
  uploadAuthorityDocumentRoute,
  acceptAuthorityDocumentRoute,
  requestAuthorityWaiverRoute,
  listAuthorityGatesRoute,
  getAuthorityGateRoute,
  listAuthorityPenaltiesRoute,
  createAuthorityPenaltyRoute,
  changeAuthorityPenaltyStatusRoute,
  getAuthorityPenaltyAmountRoute,
  recordAuthorityPenaltyAmountRoute,
  listAuthorityChargesRoute,
  recordAuthorityChargeRoute,
  listCastingWindowsRoute,
  recordCastingRoute,
] as const;
