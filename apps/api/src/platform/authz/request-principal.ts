import type { Principal } from '@pm/policy';
import type { FastifyRequest } from 'fastify';

/**
 * The authenticated caller as the policy service sees it. The future
 * auth-session module (ADR-0011) builds this from the session and sets it on
 * the request before any guard runs; until then nothing populates it and every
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
  actor?: AuthorisedActor;
};

/** The service-layer actor for this request, present only on a request the guard allowed. */
export function getRequestActor(request: PrincipalRequest): AuthorisedActor | undefined {
  return request.actor;
}

export function toActor(principal: RequestPrincipal): AuthorisedActor {
  return { tenantId: principal.tenantId, actorUserId: principal.userId };
}

export function getRequestPrincipal(request: PrincipalRequest): RequestPrincipal | undefined {
  return request.principal;
}
