import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';
import { ownerBriefQuerySchema, ownerBriefSchema } from './schemas.js';

const problem = (description: string) => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const getOwnerBriefRoute = defineRoute({
  operationId: 'getOwnerBrief',
  method: 'get',
  path: '/v1/projects/{projectId}/owner-brief',
  summary: 'The weekly brief of the project as the caller may see it (developer and PMC only)',
  tags: ['owner-brief'],
  query: ownerBriefQuerySchema,
  responses: {
    200: { description: 'The brief.', schema: ownerBriefSchema },
    400: problem('`VALIDATION_FAILED`: an unknown or out-of-range parameter.'),
    403: problem('The caller is not on the owner side, or lacks a permission of a section.'),
    404: problem('No such project for the caller.'),
  },
});

export const OWNER_BRIEF_ROUTES = [getOwnerBriefRoute] as const;
