import type { RouteContract } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotentRequest,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { Caller } from './caller.js';

/** The `Idempotency-Key` of a create, bound to who sends what where (conventions section 4). */
export function idempotentRequestOf(
  request: FastifyRequest,
  caller: Caller,
  route: RouteContract,
  body: unknown,
): IdempotentRequest {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  return {
    tenantId: caller.tenantId,
    userId: caller.userId,
    key,
    fingerprint: fingerprintRequest({
      method: 'POST',
      routeTemplate: route.path,
      pathParams: {},
      body,
    }),
  };
}
