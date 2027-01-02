import type { FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';

/** A person acting on the books of the company they work in. */
export interface BooksActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

export function booksActorOf(request: FastifyRequest): BooksActor {
  const principal = getRequestPrincipal(request);
  const { company } = request as PrincipalRequest;
  // The guard has answered before a handler runs; this only protects a route wired without it.
  if (principal === undefined || company === undefined) {
    throw new Error('A company route has no company.');
  }
  return { tenantId: principal.tenantId, userId: principal.userId, orgId: company.orgId };
}

/** Row security then shows this company's own rows and no others. */
export const booksScope = (actor: BooksActor): RequestScope => ({
  tenantId: actor.tenantId,
  partyOrgId: actor.orgId,
});

/**
 * The books of one company: the path names it. The company decision answers 404 for any company
 * but the one the caller acts for, and row security shows no other company's rows.
 */
export const companyBooksResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { organisationId } = request.params as { organisationId?: string };
  if (principal === undefined || organisationId === undefined) return undefined;
  return { tenantId: principal.tenantId, ownerOrgId: organisationId };
};
