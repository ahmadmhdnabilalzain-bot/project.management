import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../errors/domain-error.js';
import { PROBLEM_CODES } from '@pm/contracts';

/**
 * Routes whose JSON body must reach the handler as the exact bytes received, unparsed. A signed
 * device message is parsed exactly once, strictly (`parseStrictJson`): the framework's parser
 * keeps the last of a repeated member name, rounds large integers and answers 400 to bad input,
 * none of which a signature check can accept. Paths are matched without the query string.
 */
export function registerRawJsonRoutes(fastify: FastifyInstance, paths: readonly string[]): void {
  const isRawRoute = (url: string): boolean => paths.includes(url.split('?')[0] ?? url);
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
