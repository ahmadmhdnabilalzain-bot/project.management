import { PROBLEM_CODES } from '@pm/contracts';
import type { CompanySeat, Permission } from '@pm/policy';
import { decideCompany } from '@pm/policy';
import type { FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';

/** A person acting on the pay records of the company they work in. */
export interface PayActor {
  readonly tenantId: string;
  readonly userId: string;
  readonly orgId: string;
  readonly seat: CompanySeat;
}

export function payActorOf(request: FastifyRequest): PayActor {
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

/** A suspended company reads no pay records here, though it may read much else. */
export function assertNotSuspended(actor: PayActor): void {
  if (actor.seat.suspended === true) {
    throw new DomainError(PROBLEM_CODES.forbidden, 403, 'Your company is suspended.');
  }
}

/** Row security then shows this company's own rows and no others. */
export const payScope = (actor: PayActor): RequestScope => ({
  tenantId: actor.tenantId,
  partyOrgId: actor.orgId,
});

export const mayPay = (actor: PayActor, permission: Permission): boolean =>
  decideCompany(actor.seat, permission, { tenantId: actor.tenantId, ownerOrgId: actor.orgId })
    .effect === 'allow';

/**
 * The pay records of one company: the path names it. The company decision answers 404 for any
 * company but the one the caller acts for, and row security shows no other company's rows.
 */
export const companyPayResource: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const { organisationId } = request.params as { organisationId?: string };
  if (principal === undefined || organisationId === undefined) return undefined;
  return { tenantId: principal.tenantId, ownerOrgId: organisationId };
};
