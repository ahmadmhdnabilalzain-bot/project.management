import { randomUUID } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';

export const REQUEST_ID_HEADER = 'x-request-id';

/** Accepts ids a client or gateway might send; rejects anything that could forge log lines. */
const ACCEPTABLE_REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/;

export type RequestIdResolver = (request: { readonly headers: IncomingHttpHeaders }) => string;

/**
 * Resolves the request id once per request: the inbound `x-request-id` when it
 * is well-formed, otherwise a generated id. The result is memoised per request
 * object so Fastify and the logger always agree on the same id.
 */
export function createRequestIdResolver(generate: () => string = randomUUID): RequestIdResolver {
  const resolved = new WeakMap<object, string>();
  return (request) => {
    const existing = resolved.get(request);
    if (existing !== undefined) {
      return existing;
    }
    const inbound = request.headers[REQUEST_ID_HEADER];
    const requestId =
      typeof inbound === 'string' && ACCEPTABLE_REQUEST_ID.test(inbound) ? inbound : generate();
    resolved.set(request, requestId);
    return requestId;
  };
}

/** Process-wide resolver shared by the HTTP adapter and the logger. */
export const resolveRequestId: RequestIdResolver = createRequestIdResolver();
