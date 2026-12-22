import { AUTH_ROUTES } from './auth/index.js';
import { healthResponseSchema, readinessResponseSchema } from './health.js';
import { openApiDocumentSchema } from './openapi-document.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from './problem.js';
import { defineRoute, type ResponseContract, type RouteContract } from './route-contract.js';

// Contract files import these from './route-contract.js', never from here: this file imports them.
export * from './route-contract.js';

const problemResponse = (description: string): ResponseContract => ({
  description,
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
});

export const livenessRoute = defineRoute({
  operationId: 'getHealth',
  method: 'get',
  path: '/health',
  summary: 'Liveness probe',
  tags: ['operations'],
  responses: {
    200: { description: 'The process is alive.', schema: healthResponseSchema },
  },
});

export const readinessRoute = defineRoute({
  operationId: 'getReady',
  method: 'get',
  path: '/ready',
  summary: 'Readiness probe (checks the database)',
  tags: ['operations'],
  responses: {
    200: { description: 'All dependencies are reachable.', schema: readinessResponseSchema },
    503: { description: 'A dependency is down.', schema: readinessResponseSchema },
  },
});

export const openApiRoute = defineRoute({
  operationId: 'getOpenApiDocument',
  method: 'get',
  path: '/openapi.json',
  summary: 'This OpenAPI 3.1 document',
  tags: ['operations'],
  responses: {
    200: { description: 'The OpenAPI 3.1 document.', schema: openApiDocumentSchema },
    500: problemResponse('Unexpected server error.'),
  },
});

/**
 * The routes whose contracts live in this package. A module that keeps its contracts in the API
 * adds them to `apps/api/src/modules/openapi/api-routes.ts`, which builds the published document.
 */
export const ALL_ROUTES: readonly RouteContract[] = [
  livenessRoute,
  readinessRoute,
  openApiRoute,
  ...AUTH_ROUTES,
];
