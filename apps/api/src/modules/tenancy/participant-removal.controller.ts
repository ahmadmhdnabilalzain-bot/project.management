import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { ResourceContext } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  type PrincipalRequest,
  RequirePermission,
} from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { TenancyNotFoundError } from './domain/tenancy.errors.js';
import {
  getRemovalPreviewRoute,
  removalRequestSchema,
  type RemovalPreview,
  type RemovalRequest,
  removeParticipantRoute,
} from './participant-removal.contract.js';
import { ParticipantRemovalService } from './services/participant-removal.service.js';
import { translateRemovalError } from './services/participant.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

const hostResource = (request: PrincipalRequest): ResourceContext | undefined => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : { tenantId: principal.tenantId, projectId: projectId.data, ownerOrgId: principal.orgId };
};

/** HTTP transport of the removal: identify the caller, open the scope, call the service. */
@Controller()
export class ParticipantRemovalController {
  constructor(
    @Inject(ParticipantRemovalService) private readonly removals: ParticipantRemovalService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(getRemovalPreviewRoute)
  @RequirePermission('participant:hand_over', hostResource)
  preview(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('participantId', idPipe) participantId: string,
  ): Promise<RemovalPreview> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.removals.preview(tx, caller, participantId));
  }

  @Route(removeParticipantRoute)
  @RequirePermission('participant:hand_over', hostResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('participantId', idPipe) participantId: string,
    @Body(new ZodValidationPipe(removalRequestSchema)) body: RemovalRequest,
  ): Promise<unknown> {
    const { caller, scope } = callerOf(request, projectId);
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const identity = {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      projectId,
      scope,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: removeParticipantRoute.path,
        pathParams: { projectId, participantId },
        body,
      }),
    };
    const { response, replayed } = await this.idempotency
      .execute(identity, async (tx) => ({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: await this.removals.remove(tx, caller, participantId, body),
      }))
      .catch(translateRemovalError);
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }
}

/** `404` unless the caller is a participant of the project the path names. */
function callerOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.projectId !== projectId) {
    throw new TenancyNotFoundError('Participant');
  }
  return { caller: { principal, projectId }, scope };
}
