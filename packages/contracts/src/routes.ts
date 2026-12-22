import type { ZodType } from 'zod';
import { AUTH_ROUTES } from './auth/index.js';
import { healthResponseSchema, readinessResponseSchema } from './health.js';
import { disabledModulesResponseSchema } from './modules/switches-response.js';
import { openApiDocumentSchema } from './openapi-document.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from './problem.js';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface ResponseContract {
  readonly description: string;
  readonly schema: ZodType;
  /** Defaults to `application/json`. */
  readonly contentType?: string;
}

/**
 * One HTTP operation. The API registers the route from this descriptor and the
 * OpenAPI document is generated from the same descriptor, so the two cannot drift.
 */
export interface RouteContract {
  readonly operationId: string;
  readonly method: HttpMethod;
  /** OpenAPI path template, e.g. `/projects/{projectId}`. */
  readonly path: string;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly responses: Readonly<Record<number, ResponseContract>>;
}

/** Identity helper that keeps contracts literal-typed and checked. */
export function defineRoute<const T extends RouteContract>(route: T): T {
  return route;
}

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

/** Every route the API exposes. Add new contracts here so they appear in the OpenAPI document. */
export const ALL_ROUTES: readonly RouteContract[] = [
  livenessRoute,
  readinessRoute,
  openApiRoute,
  disabledModulesRoute,
  ...AUTH_ROUTES,
];
