import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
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

/**
 * The scope of every transaction of the programme: its row security admits rows by the company
 * (class PRV for the imports, the own-company view for the rest). The company is the one of the
 * authenticated principal, never one from the request.
 */
export const partyScope = (
  { tenantId, orgId }: { readonly tenantId: string; readonly orgId: string },
  projectId: string,
): RequestScope => ({ tenantId, projectId, partyOrgId: orgId });
