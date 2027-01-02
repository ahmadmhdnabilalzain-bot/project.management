import { PROBLEM_CODES } from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { CommandRequest, CommandResult } from './progress.commands.js';

export function commandRequest(request: FastifyRequest, projectId: string): CommandRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { caller: { tenantId, userId, orgId }, projectId, headers: request.headers };
}

/** Who reads the programme: a draft of it is shown to contractors only. */
export interface PlanReader {
  readonly tenantId: string;
  readonly seesDrafts: boolean;
}

export function principalOf(request: FastifyRequest): Principal {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return principal;
}

export function readerOf(request: FastifyRequest): PlanReader {
  const principal = principalOf(request);
  return { tenantId: principal.tenantId, seesDrafts: principal.partyType === 'contractor' };
}

export function send(reply: FastifyReply, { response, replayed }: CommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
