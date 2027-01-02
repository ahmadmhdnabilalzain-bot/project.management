import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * A larger body limit for the few routes whose request is legitimately large; every other route
 * keeps the application's. Paths are the routes as registered (`:param`). `admit` runs before such
 * a body is read and throws to refuse it, so that a stranger cannot make the server take in
 * megabytes; the route's own guard still decides afterwards. Register before the routes are added.
 */
export function registerRouteBodyLimits(
  fastify: FastifyInstance,
  limits: Readonly<Record<string, number>>,
  admit: (request: FastifyRequest) => Promise<void>,
): void {
  fastify.addHook('onRoute', (route) => {
    const limit = limits[route.url];
    if (limit === undefined) return;
    route.bodyLimit = limit;
    route.onRequest = [route.onRequest ?? []].flat().concat(async (request) => admit(request));
  });
}
