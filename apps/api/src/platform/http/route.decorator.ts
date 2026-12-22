import { applyDecorators, RequestMapping, RequestMethod } from '@nestjs/common';
import type { HttpMethod, RouteContract } from '@pm/contracts';

const METHODS: Readonly<Record<HttpMethod, RequestMethod>> = {
  get: RequestMethod.GET,
  post: RequestMethod.POST,
  put: RequestMethod.PUT,
  patch: RequestMethod.PATCH,
  delete: RequestMethod.DELETE,
};

/** OpenAPI `{id}` template -> Nest/Fastify `:id` parameter. */
export function toFrameworkPath(openApiPath: string): string {
  return openApiPath.replaceAll(/\{(\w+)\}/g, ':$1');
}

/**
 * Registers a handler from its contract in `@pm/contracts`, so the live route
 * and the published OpenAPI document are driven by the same definition.
 */
export function Route(contract: RouteContract): MethodDecorator {
  return applyDecorators(
    RequestMapping({ path: toFrameworkPath(contract.path), method: METHODS[contract.method] }),
  );
}
