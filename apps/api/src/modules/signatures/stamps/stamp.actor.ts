import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal, type ResourceResolver } from '../../../platform/authz/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';

/** A person acting for the company whose stamps these are. */
export interface StampActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
}

export function stampActorOf(request: FastifyRequest): StampActor {
  const principal = getRequestPrincipal(request);
  // The guard has answered before a handler runs; this only protects a route wired without it.
  if (principal === undefined) throw new Error('A stamp route has no principal.');
  return { tenantId: principal.tenantId, userId: principal.userId, orgId: principal.orgId };
}

/** Row security then shows this company's own rows and no others. */
export const stampScope = (actor: StampActor): RequestScope => ({
  tenantId: actor.tenantId,
  partyOrgId: actor.orgId,
});

/** The company the caller acts for: the routes name no other. */
export const ownStamps: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) return undefined;
  return { tenantId: principal.tenantId, ownerOrgId: principal.orgId };
};
