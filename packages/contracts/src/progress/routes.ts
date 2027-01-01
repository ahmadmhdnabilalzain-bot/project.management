import { problemDetailsSchema, PROBLEM_CONTENT_TYPE } from '../problem.js';
import { defineRoute, type ResponseContract } from '../route-contract.js';
import {
  progressEntrySchema,
  progressNodePageSchema,
  progressOverviewSchema,
  progressSeriesSchema,
  progressVerificationSchema,
} from './schemas.js';

const problem = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

const commandProblems = {
  400: problem('Bad body or `Idempotency-Key`.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not do this.'),
  404: problem('The project or the path record does not exist for the caller.'),
  409: problem('The same `Idempotency-Key` is still in progress.'),
  422: problem('A business rule refused the value; see `code`.'),
};

export const recordProgressEntryRoute = defineRoute({
  operationId: 'recordProgressEntry',
  method: 'post',
  path: '/v1/projects/{projectId}/progress/entries',
  summary: 'Record a progress claim for one WBS leaf',
  tags: ['progress'],
  responses: {
    201: { description: 'The claim as stored.', schema: progressEntrySchema },
    ...commandProblems,
  },
});

export const verifyProgressEntryRoute = defineRoute({
  operationId: 'verifyProgressEntry',
  method: 'post',
  path: '/v1/projects/{projectId}/progress/entries/{entryId}/verifications',
  summary: 'Accept, adjust or reject a progress claim (`If-Match`: the leaf version)',
  tags: ['progress'],
  responses: {
    201: { description: 'The decision as stored.', schema: progressVerificationSchema },
    ...commandProblems,
    409: problem(
      '`STALE_VERSION`: the leaf changed, or the same `Idempotency-Key` is in progress.',
    ),
    428: problem('`If-Match` is missing.'),
  },
});

const readProblems = {
  400: problem('Bad query.'),
  401: problem('Authentication required.'),
  403: problem('The caller may not see this.'),
  404: problem('The project or the node does not exist for the caller.'),
};

export const getProgressOverviewRoute = defineRoute({
  operationId: 'getProgressOverview',
  method: 'get',
  path: '/v1/projects/{projectId}/progress/overview',
  summary: 'Planned, claimed and certified progress of the project and its packages',
  tags: ['progress'],
  responses: {
    200: { description: 'The overview.', schema: progressOverviewSchema },
    ...readProblems,
  },
});

export const getProgressSeriesRoute = defineRoute({
  operationId: 'getProgressSeries',
  method: 'get',
  path: '/v1/projects/{projectId}/progress/s-curve',
  summary: 'Planned, claimed and certified progress week by week',
  tags: ['progress'],
  responses: {
    200: {
      description: 'The curve of the project or of one package.',
      schema: progressSeriesSchema,
    },
    ...readProblems,
  },
});

export const listProgressNodesRoute = defineRoute({
  operationId: 'listProgressNodes',
  method: 'get',
  path: '/v1/projects/{projectId}/progress/nodes',
  summary: 'One page of the children of a WBS node with their progress',
  tags: ['progress'],
  responses: {
    200: { description: 'A page of nodes in tree order.', schema: progressNodePageSchema },
    ...readProblems,
  },
});
