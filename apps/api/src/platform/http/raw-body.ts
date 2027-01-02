import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../errors/domain-error.js';
import { PROBLEM_CODES } from '@pm/contracts';

/**
 * Routes whose JSON body must reach the handler as the exact bytes received, unparsed. A signed
 * device message is parsed exactly once, strictly (`parseStrictJson`): the framework's parser
 * keeps the last of a repeated member name, rounds large integers and answers 400 to bad input,
 * none of which a signature check can accept. Paths are matched without the query string. These
 * routes take their own, smaller `bodyLimit` (413 above it); register before the routes are added.
 */
export function registerRawJsonRoutes(
  fastify: FastifyInstance,
  paths: readonly string[],
  bodyLimit: number,
): void {
  const isRawRoute = (url: string): boolean => paths.includes(url.split('?')[0] ?? url);
  fastify.addHook('onRoute', (route) => {
    if (paths.includes(route.url)) {
      route.bodyLimit = bodyLimit;
    }
  });
  // Only these routes: retag their JSON so the generic JSON parser never sees them.
  fastify.addHook('onRequest', (request, _reply, done) => {
    const type = request.headers['content-type'];
    if (isRawRoute(request.url) && typeof type === 'string' && /^application\/json\b/i.test(type)) {
      request.headers['content-type'] = 'application/octet-stream';
    }
    done();
  });
  fastify.addContentTypeParser<Buffer>(
    'application/octet-stream',
    { parseAs: 'buffer' },
    (request, body, done) => {
      if (isRawRoute(request.url)) {
        done(null, body);
        return;
      }
      done(new DomainError(PROBLEM_CODES.unsupportedMediaType, 415, 'Unsupported media type.'));
    },
  );
}

/** The request body bytes of a raw JSON route, or null when there is none. */
export function getRawBody(request: FastifyRequest): Buffer | null {
  return Buffer.isBuffer(request.body) ? request.body : null;
}

/**
 * Routes that take a file as the whole request body, as the bytes sent. Any other route answers 415
 * to the content type. Paths are Fastify route patterns; register before the routes are added.
 */
export function registerFileRoutes(
  fastify: FastifyInstance,
  options: {
    readonly paths: readonly string[];
    readonly contentType: string;
    readonly bodyLimit: number;
  },
): void {
  const { paths, contentType, bodyLimit } = options;
  fastify.addHook('onRoute', (route) => {
    if (paths.includes(route.url)) {
      route.bodyLimit = bodyLimit;
    }
  });
  fastify.addContentTypeParser<Buffer>(
    contentType,
    { parseAs: 'buffer' },
    (request, body, done) => {
      if (paths.includes(request.routeOptions.url ?? '')) {
        done(null, body);
        return;
      }
      done(new DomainError(PROBLEM_CODES.unsupportedMediaType, 415, 'Unsupported media type.'));
    },
  );
}
