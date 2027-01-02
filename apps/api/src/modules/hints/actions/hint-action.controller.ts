import { Body, Controller, Headers, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  addressHintRoute,
  adoptHintRequestSchema,
  type AdoptHintRequest,
  adoptHintRoute,
  dismissHintRoute,
  giveHintFeedbackRoute,
  type Hint,
  hintFeedbackRequestSchema,
  type HintFeedbackRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { submittalAccess } from '../../document-control/submittals/submittal.access.js';
import { hintRouteResource } from '../hints.resources.js';
import { callerOf } from '../runs/hint-run.controller.js';
import { HintActionService } from './hint-action.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const mayView = () => RequirePermission('ai_hint:view', hintRouteResource('ai_hint:view'));

@Controller()
export class HintActionController {
  constructor(@Inject(HintActionService) private readonly actions: HintActionService) {}

  @Route(dismissHintRoute)
  @HttpCode(200)
  @mayView()
  async dismiss(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('hintId', idPipe) hintId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Hint> {
    const caller = callerOf(request, projectId);
    return this.actions.dismiss(caller, projectId, hintId, parseIfMatch(ifMatch));
  }

  @Route(addressHintRoute)
  @HttpCode(200)
  @mayView()
  async address(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('hintId', idPipe) hintId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Hint> {
    const caller = callerOf(request, projectId);
    return this.actions.address(caller, projectId, hintId, parseIfMatch(ifMatch));
  }

  @Route(giveHintFeedbackRoute)
  @HttpCode(200)
  @RequirePermission('ai_hint:feedback', hintRouteResource('ai_hint:feedback'))
  async feedback(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('hintId', idPipe) hintId: string,
    @Body(new ZodValidationPipe(hintFeedbackRequestSchema)) body: HintFeedbackRequest,
  ): Promise<Hint> {
    return this.actions.feedback(callerOf(request, projectId), projectId, hintId, body);
  }

  @Route(adoptHintRoute)
  @RequirePermission('ai_hint:adopt', hintRouteResource('ai_hint:adopt'))
  async adopt(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('hintId', idPipe) hintId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(adoptHintRequestSchema)) body: AdoptHintRequest,
  ): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    const key = parseIdempotencyKey(keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never absent.');
    const caller = callerOf(request, projectId);
    const principal = getRequestPrincipal(request);
    // `callerOf` has answered 401 already when there is none.
    if (principal === undefined) throw new Error('No principal after authentication.');
    const submittals = submittalAccess(principal, projectId);
    const { response, replayed } = await this.actions.adopt(
      { ...caller, submittals },
      projectId,
      hintId,
      version,
      key,
      body,
    );
    reply
      .status(response.status)
      .headers(
        replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      );
    return response.body;
  }
}
