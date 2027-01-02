import type { FastifyInstance } from 'fastify';

/**
 * A larger body limit for the few routes whose request is legitimately large; every other route
 * keeps the application's. Paths are the routes as registered (`:param`). Register before the
 * routes are added.
 */
export function registerRouteBodyLimits(
  fastify: FastifyInstance,
  limits: Readonly<Record<string, number>>,
): void {
  fastify.addHook('onRoute', (route) => {
    const limit = limits[route.url];
    if (limit !== undefined) route.bodyLimit = limit;
  });
}
