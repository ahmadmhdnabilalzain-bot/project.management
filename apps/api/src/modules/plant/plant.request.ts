/** The caller of a plant route: a participant of the project the path names, or `404`. */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import type { PlantCaller } from './plant.access.js';
import type { PlantCommandResult } from './plant.commands.js';
import { plantNotFound } from './plant.errors.js';

export const idPipe = new ZodValidationPipe(z.uuid());

export function plantRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: PlantCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw plantNotFound();
  if (scope.projectId !== projectId) throw plantNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

export function send(reply: FastifyReply, { response, replayed }: PlantCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
