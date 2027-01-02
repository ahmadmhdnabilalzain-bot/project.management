import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  changeSubmittalDatesRoute,
  getSubmittalDatesRoute,
  PROBLEM_CODES,
  submittalDateChangeSchema,
  type SubmittalDateChange,
  type SubmittalDates,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../../platform/concurrency/index.js';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../../platform/idempotency/index.js';
import { submittalAccess } from '../submittal.access.js';
import { submittalRouteResource } from '../submittal.resource.js';
import { SubmittalDateCommands } from './date.commands.js';
import { SubmittalDateService } from './date.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function readerOf(request: FastifyRequest, projectId: string, submittalId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return {
    scope,
    projectId,
    submittalId,
    caller: { tenantId: principal.tenantId, userId: principal.userId, orgId: principal.orgId },
    access: submittalAccess(principal, projectId),
  };
}

/**
 * The guard asks only that the caller sees submittals here: which side may make which change
 * depends on the record, so `SubmittalDateService` decides that.
 */
@Controller()
export class SubmittalDateController {
  constructor(
    @Inject(SubmittalDateService) private readonly dates: SubmittalDateService,
    @Inject(SubmittalDateCommands) private readonly commands: SubmittalDateCommands,
  ) {}

  @Route(getSubmittalDatesRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
  ): Promise<SubmittalDates> {
    const { scope, ...reader } = readerOf(request, projectId, submittalId);
    const answer = await this.dates.open(scope, reader);
    void reply.header('etag', formatRowVersionEtag(answer.version));
    return answer;
  }

  @Route(changeSubmittalDatesRoute)
  @RequirePermission('submittal:view', submittalRouteResource('submittal:view'))
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('submittalId', idPipe) submittalId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(submittalDateChangeSchema)) body: SubmittalDateChange,
  ): Promise<SubmittalDates> {
    const result = await this.commands.change({
      ...readerOf(request, projectId, submittalId),
      keyHeader,
      ifMatch,
      body,
    });
    void reply.status(result.status).headers(result.headers);
    return result.body;
  }
}
