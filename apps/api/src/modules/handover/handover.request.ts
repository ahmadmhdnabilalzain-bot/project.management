/** The caller of a handover route: a participant of the project the path names, or `404`. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import type { HandoverCaller } from './handover.access.js';
import type { HandoverCommandResult } from './handover.idempotency.js';
import { handoverNotFound } from './handover.errors.js';

export const idPipe = new ZodValidationPipe(z.uuid());

export function handoverRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: HandoverCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw handoverNotFound();
  if (scope.projectId !== projectId) throw handoverNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

export function send(reply: FastifyReply, { response, replayed }: HandoverCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
