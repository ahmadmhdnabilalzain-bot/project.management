import { ATTACHMENT_ROUTES } from './attachments/index.js';
import { AUTH_ROUTES } from './auth/index.js';
import {
  healthDetailsResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from './health.js';
import { disabledModulesResponseSchema } from './modules/switches-response.js';
import { openApiDocumentSchema } from './openapi-document.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from './problem.js';
import { defineRoute, type ResponseContract, type RouteContract } from './route-contract.js';
import { SIGNATURE_ROUTES } from './signatures/signing.js';
import { WORKFLOW_ROUTES } from './workflow/decision.js';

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

export const healthDetailsRoute = defineRoute({
  operationId: 'getHealthDetails',
  method: 'get',
  path: '/health/details',
  summary: 'Client, version and commit of this installation (administrators)',
  tags: ['operations'],
  responses: {
    200: { description: 'What is running.', schema: healthDetailsResponseSchema },
    401: problemResponse('Not signed in.'),
    404: problemResponse('Signed in, but not an administrator: the details do not exist for you.'),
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

export const disabledModulesRoute = defineRoute({
  operationId: 'getDisabledModules',
  method: 'get',
  path: '/modules',
  summary: 'The switched-off modules of this installation',
  tags: ['operations'],
  responses: {
    200: { description: 'Ids of the modules that are off.', schema: disabledModulesResponseSchema },
  },
});

/**
 * The routes whose contracts live in this package. A module that keeps its contracts in the API
 * adds them to `apps/api/src/api-routes.ts`, which builds the published document.
 */
export const ALL_ROUTES: readonly RouteContract[] = /* @__PURE__ */ allRoutes();

/**
 * A function, and marked pure where it is called: spread into the constant itself, these lists
 * stay in every bundle that imports anything of this package, and the web's first load with them.
 */
function allRoutes(): readonly RouteContract[] {
  return [
    livenessRoute,
    readinessRoute,
    healthDetailsRoute,
    openApiRoute,
    disabledModulesRoute,
    ...AUTH_ROUTES,
    ...SIGNATURE_ROUTES,
    ...WORKFLOW_ROUTES,
    ...ATTACHMENT_ROUTES,
  ];
}
