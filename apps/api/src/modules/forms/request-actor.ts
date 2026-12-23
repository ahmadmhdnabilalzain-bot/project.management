import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { Actor } from './form-template.repository.js';
import { viewerOf } from './template-access.js';

/** The authenticated caller. The guard answers 401 first; this covers a route wired without it. */
export function actorOf(request: FastifyRequest): Actor {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    ...viewerOf(principal),
  };
}
