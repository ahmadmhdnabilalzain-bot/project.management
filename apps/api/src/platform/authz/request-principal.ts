import type { Principal } from '@pm/policy';
import type { FastifyRequest } from 'fastify';

/**
 * The authenticated caller as the policy service sees it. The future
 * auth-session module (ADR-0011) builds this from the session and sets it on
 * the request before any guard runs; until then nothing populates it and every
 * guarded route answers 401.
 */
export type RequestPrincipal = Principal;

/** A Fastify request after the auth-session module has attached the principal. */
export type PrincipalRequest = FastifyRequest & { principal?: RequestPrincipal };

export function getRequestPrincipal(request: PrincipalRequest): RequestPrincipal | undefined {
  return request.principal;
}
