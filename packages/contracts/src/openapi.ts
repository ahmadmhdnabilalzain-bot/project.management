import { z } from 'zod';
import type { OpenApiDocument } from './openapi-document.js';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from './problem.js';
import type { ResponseContract, RouteContract } from './routes.js';

/**
 * `info.version` of the API's document: the SemVer of the contract (docs/api/conventions.md), not
 * of the release. The document is public, so it must not say which release is installed.
 */
export const API_CONTRACT_VERSION = '1.0.0';

export interface OpenApiInfo {
  readonly title: string;
  readonly version: string;
  readonly description?: string;
}

type JsonObject = Record<string, unknown>;

const PROBLEM_REF = '#/components/schemas/ProblemDetails';

/** Zod -> JSON Schema 2020-12, which is the dialect OpenAPI 3.1 uses. */
function toJsonSchema(schema: z.ZodType): JsonObject {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    unrepresentable: 'any',
  });
  return rest;
}

function buildResponse(response: ResponseContract): JsonObject {
  return {
    description: response.description,
    content: {
      [response.contentType ?? 'application/json']: { schema: toJsonSchema(response.schema) },
    },
  };
}

function buildOperation(route: RouteContract): JsonObject {
  const responses: Record<string, JsonObject> = {};
  for (const [status, response] of Object.entries(route.responses)) {
    responses[status] = buildResponse(response);
  }
  // Every operation can fail with a Problem Details body (Standards §4).
  responses['default'] = {
    description: 'Problem Details (RFC 9457).',
    content: { [PROBLEM_CONTENT_TYPE]: { schema: { $ref: PROBLEM_REF } } },
  };
  return {
    operationId: route.operationId,
    summary: route.summary,
    tags: [...route.tags],
    responses,
  };
}

/** Builds the OpenAPI 3.1 document from route contracts. Pure and deterministic. */
export function buildOpenApiDocument(
  routes: readonly RouteContract[],
  info: OpenApiInfo,
): OpenApiDocument {
  const paths: Record<string, JsonObject> = {};
  for (const route of routes) {
    paths[route.path] = { ...paths[route.path], [route.method]: buildOperation(route) };
  }
  return {
    openapi: '3.1.0',
    info: { ...info },
    // Route paths are relative to this server: the API serves every route under /api.
    servers: [{ url: '/api' }],
    paths,
    components: { schemas: { ProblemDetails: toJsonSchema(problemDetailsSchema) } },
  };
}
