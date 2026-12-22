/** What both contract controllers share: who is asking, and the scope their statements run in. */
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import type { ContractCaller } from './contract-caller.js';
import type { ContractCommandResult } from './contract.commands.js';
import { contractNotFound } from './contract-errors.js';

export interface ContractRequest {
  readonly caller: ContractCaller;
  readonly scope: RequestScope;
}

/** `404` unless the caller is a participant of the project the path names. */
export function contractRequest(request: FastifyRequest, projectId: string): ContractRequest {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const scope = getRequestScope(request);
  if (scope?.participantId === undefined || scope.projectId !== projectId) {
    throw contractNotFound();
  }
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** Writes the stored or the replayed answer of a command. */
export function send(reply: FastifyReply, { response, replayed }: ContractCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
