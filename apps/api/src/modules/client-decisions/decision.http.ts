/** What both decision controllers read from a request, and how they answer it. */
import { HttpStatus } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, getRequestScope } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { decisionAccess } from './decision.access.js';
import type { DecisionAnswer } from './decision.commands.js';

export const DECISION_CLOCK = Symbol('DECISION_CLOCK');

export const idPipe = new ZodValidationPipe(z.uuid());

export function scopeOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(
      PROBLEM_CODES.unauthorized,
      HttpStatus.UNAUTHORIZED,
      'Authentication is required.',
    );
  }
  const { tenantId, userId, orgId } = principal;
  return {
    caller: { tenantId, userId, orgId },
    principal,
    access: decisionAccess(principal, projectId),
    projectId,
  };
}

export function requestScope(request: FastifyRequest) {
  const scope = getRequestScope(request);
  if (scope === undefined) throw new Error('A project route has no request scope.');
  return scope;
}

/** The identity of a keyed write on one decision. */
export function keyedTarget(
  request: FastifyRequest,
  projectId: string,
  id: string,
  keyHeader: string | undefined,
) {
  return { ...scopeOf(request, projectId), id, scope: requestScope(request), keyHeader };
}

export function sendAnswer(reply: FastifyReply, answer: DecisionAnswer) {
  reply.status(answer.status).headers(answer.headers);
  return answer.body;
}
