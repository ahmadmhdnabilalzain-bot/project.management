import { RequestMethod, type INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../src/platform/authz/public.decorator.js';
import { API_PREFIX } from '../../src/bootstrap/configure-http-app.js';

export interface UserRoute {
  readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** With the global prefix; parameters keep their `:name` form. */
  readonly path: string;
}

const UNSAFE: Partial<Record<RequestMethod, UserRoute['method']>> = {
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.PATCH]: 'PATCH',
  [RequestMethod.DELETE]: 'DELETE',
};

/**
 * Every state-changing route of the running application that needs a signed-in user. Read from
 * the application itself, so a new route is covered without being listed here.
 */
export function unsafeUserRoutes(app: INestApplication): UserRoute[] {
  const routes: UserRoute[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype } of module.controllers.values()) {
      const prototype = (metatype as { prototype: Record<string, unknown> }).prototype;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const path = Reflect.getMetadata(PATH_METADATA, handler) as string | undefined;
        const method = UNSAFE[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod];
        if (path === undefined || method === undefined) continue;
        if (Reflect.getMetadata(IS_PUBLIC_KEY, handler) === true) continue;
        routes.push({ method, path: `/${API_PREFIX}/${path.replace(/^\//, '')}` });
      }
    }
  }
  return routes;
}
