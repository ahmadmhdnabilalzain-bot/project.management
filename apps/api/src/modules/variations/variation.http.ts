/** What both controllers share: who is asking, and the scope their statements run in. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { ContractCaller } from '../contracts/index.js';
import type { VariationCommandResult } from './variation.commands.js';
import { variationNotFound } from './variation.errors.js';

export interface VariationRequest {
  readonly caller: ContractCaller;
  readonly scope: RequestScope;
}

/** `404` unless the caller is a participant of the project the path names. */
export function variationRequest(request: FastifyRequest, projectId: string): VariationRequest {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw variationNotFound();
  if (scope.projectId !== projectId) throw variationNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** Writes the stored or the replayed answer of a command. */
export function send(reply: FastifyReply, { response, replayed }: VariationCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
