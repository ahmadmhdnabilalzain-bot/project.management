import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { SiteCaller } from './site-settings.service.js';

export function principalOf(request: FastifyRequest): Principal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

export function callerOf(request: FastifyRequest): SiteCaller {
  const principal = principalOf(request);
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: principal.orgId,
    administrator: principal.assignments.some(({ roleId }) => roleId === 'tenant_admin'),
  };
}
