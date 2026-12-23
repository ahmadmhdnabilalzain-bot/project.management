import { Body, Controller, Inject, Optional, Param, Req, Res } from '@nestjs/common';
import { PROBLEM_CODES } from '@pm/contracts';
import { decide, type DecideOptions, type Principal } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { z } from 'zod';
import {
  AUTHZ_OPTIONS,
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { DomainError } from '../../platform/errors/domain-error.js';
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
import { removalResource } from './participant-removal.resource.js';
import { ParticipantRemovalService } from './services/participant-removal.service.js';
import { translateRemovalError } from './services/participant.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the removal: identify the caller, open the scope, call the service. */
@Controller()
export class ParticipantRemovalController {
  constructor(
    @Inject(ParticipantRemovalService) private readonly removals: ParticipantRemovalService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @InjectPinoLogger(ParticipantRemovalController.name) private readonly logger: PinoLogger,
    @Optional() @Inject(AUTHZ_OPTIONS) private readonly policy?: DecideOptions,
  ) {}

  private requireRemove(request: FastifyRequest, principal: Principal): void {
    const permission = 'participant:remove';
    const resource = removalResource(request);
    const decision =
      resource instanceof Promise || resource === undefined
        ? undefined
        : decide({ principal, permission, resource, options: this.policy ?? {} });
    const effect = decision?.effect ?? 'deny';
    this.logger.info(
      {
        principalId: principal.userId,
        permission,
        resourceType: 'participant',
        effect,
        reason: decision?.reason,
      },
      'Authorization decision',
    );
    if (effect !== 'allow') {
      throw new DomainError(
        PROBLEM_CODES.forbidden,
        403,
        'You are not permitted to perform this action.',
      );
    }
  }

  @Route(getRemovalPreviewRoute)
  @RequirePermission('participant:hand_over', removalResource)
  preview(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('participantId', idPipe) participantId: string,
  ): Promise<RemovalPreview> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.removals.preview(tx, caller, participantId));
  }

  @Route(removeParticipantRoute)
  @RequirePermission('participant:hand_over', removalResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('participantId', idPipe) participantId: string,
    @Body(new ZodValidationPipe(removalRequestSchema)) body: RemovalRequest,
  ): Promise<unknown> {
    const { caller, scope } = callerOf(request, projectId);
    // The guard asked for the hand-over; removing needs its own permission too, and is asked
    // before the key is looked up, so a replay is refused to whoever has lost it.
    this.requireRemove(request, caller.principal);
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
