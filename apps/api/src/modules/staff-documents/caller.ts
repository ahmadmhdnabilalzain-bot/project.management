import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';

export interface Caller {
  readonly tenantId: string;
  readonly userId: string;
}

export function callerOf(request: FastifyRequest): Caller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { tenantId: principal.tenantId, userId: principal.userId };
}
