/** What the controllers of the bill of quantities share. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import type { BoqCommand, BoqCommandResult } from './boq.commands.js';
import { boqNotFound } from './boq.errors.js';

export const idPipe = new ZodValidationPipe(z.uuid());

/** Prices are never cached on the way to the caller. */
export const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
export function commandOf(request: FastifyRequest, projectId: string): BoqCommand {
  const principal = getRequestPrincipal(request);
  const scope: RequestScope | undefined = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw boqNotFound();
  if (scope.projectId !== projectId) throw boqNotFound();
  const caller = { principal, projectId, participantId: scope.participantId };
  return { caller, scope, headers: request.headers };
}

export function send(reply: FastifyReply, { response, replayed }: BoqCommandResult): unknown {
  reply.status(response.status).headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
