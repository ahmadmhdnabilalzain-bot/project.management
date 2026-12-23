import { type CompanySeat, decideCompany, type Permission } from '@pm/policy';
import type { FastifyRequest } from 'fastify';
import { getRequestPrincipal, type PrincipalRequest } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';

/** A person acting for one company on a route of that company's private papers. */
export interface CompanyActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly seat: CompanySeat;
}

export function companyActorOf(request: FastifyRequest): CompanyActor {
  const principal = getRequestPrincipal(request);
  const { company } = request as PrincipalRequest;
  // The guard has answered before a handler runs; this only protects a route wired without it.
  if (principal === undefined || company === undefined) {
    throw new Error('A company route has no company.');
  }
  return {
    tenantId: principal.tenantId,
    userId: principal.userId,
    orgId: company.orgId,
    seat: company,
  };
}

/** Row security then shows this company's own rows and no others. */
export const companyScope = (actor: CompanyActor): RequestScope => ({
  tenantId: actor.tenantId,
  partyOrgId: actor.orgId,
});

export const mayCompany = (actor: CompanyActor, permission: Permission): boolean =>
  decideCompany(actor.seat, permission, { tenantId: actor.tenantId, ownerOrgId: actor.orgId })
    .effect === 'allow';
