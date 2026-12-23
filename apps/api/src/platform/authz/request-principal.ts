import type { CompanySeat, Principal } from '@pm/policy';
import type { FastifyRequest } from 'fastify';
import type { RequestScope } from '../database/scope-transaction.js';

/**
 * The authenticated caller as the policy service sees it. The `PrincipalSource` of the
 * auth-session module (ADR-0011) sets it; where that module is off, nothing does and every
 * guarded route answers 401.
 */
export type RequestPrincipal = Principal;

/**
 * The acting user and tenant in the shape every service takes as its
 * `ActorContext` (tenancy and project-structure modules). Structurally identical
 * on purpose: the platform layer never imports from a module.
 */
export interface AuthorisedActor {
  readonly tenantId: string;
  readonly actorUserId: string;
}

/**
 * A Fastify request after the auth-session module has attached the principal.
 * `actor` is set by `PolicyGuard` only after a decision allows the request.
 */
export type PrincipalRequest = FastifyRequest & {
  principal?: RequestPrincipal;
  /** The caller's company roles, on a company route only. */
  company?: CompanySeat;
  /** The caller's project seats, one principal each, on a reference read only. */
  referenceSeats?: readonly Principal[];
  /** The caller's scope for `withScope`, set together with `principal`. */
  scope?: RequestScope;
  actor?: AuthorisedActor;
};

/** The service-layer actor for this request, present only on a request the guard allowed. */
export function getRequestActor(request: PrincipalRequest): AuthorisedActor | undefined {
  return request.actor;
}

export function toActor(principal: RequestPrincipal): AuthorisedActor {
  return { tenantId: principal.tenantId, actorUserId: principal.userId };
}

export function getRequestScope(request: PrincipalRequest): RequestScope | undefined {
  return request.scope;
}

export function getRequestPrincipal(request: PrincipalRequest): RequestPrincipal | undefined {
  return request.principal;
}
