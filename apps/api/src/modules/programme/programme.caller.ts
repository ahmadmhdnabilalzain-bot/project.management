import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { ProgrammeCaller } from './programme.service.js';

export function callerOf(request: FastifyRequest): ProgrammeCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { tenantId, userId, orgId };
}
