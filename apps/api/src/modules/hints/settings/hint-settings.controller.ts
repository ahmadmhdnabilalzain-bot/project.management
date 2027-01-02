import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  getHintProjectSettingsRoute,
  getHintSettingsRoute,
  type HintCheckResponse,
  type HintProjectSettingsResponse,
  listHintChecksRoute,
  putHintCheckRoute,
  updateHintCheckRequestSchema,
  type UpdateHintCheckRequest,
  PROBLEM_CODES,
  putHintProjectSettingsRoute,
  putHintSettingsRoute,
  type AssistantSettingsResponse,
  type UpdateAssistantSettingsRequest,
  updateHintProjectSettingsRequestSchema,
  type UpdateHintProjectSettingsRequest,
  updateHintSettingsRequestSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CompanyRoute,
  getRequestPrincipal,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { installationAiSettings } from '../../assistant/assistant.resources.js';
import {
  type AssistantSettingsService,
  type SettingsCaller,
} from '../../assistant/settings/settings.service.js';

import { HintCheckSettingsService } from '../monitoring/check-settings.service.js';

/** The shared settings service, set up for the hints. */
export const HINT_SETTINGS = Symbol('HINT_SETTINGS');

const projectPipe = new ZodValidationPipe(z.uuid());
const checkPipe = new ZodValidationPipe(z.string().max(10));

function callerOf(request: FastifyRequest): SettingsCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { tenantId: principal.tenantId, userId: principal.userId };
}

function tagged<T extends { rowVersion: number }>(reply: FastifyReply, body: T): T {
  reply.header('etag', formatRowVersionEtag(body.rowVersion));
  return body;
}

/** HTTP transport of the hint switches: the host administrator's, as the assistant's are. */
@Controller()
export class HintSettingsController {
  constructor(
    @Inject(HINT_SETTINGS) private readonly settings: AssistantSettingsService,
    @Inject(HintCheckSettingsService) private readonly checks: HintCheckSettingsService,
  ) {}

  @Route(listHintChecksRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:view', installationAiSettings)
  async listChecks(@Req() request: FastifyRequest): Promise<{ data: HintCheckResponse[] }> {
    return { data: await this.checks.list(callerOf(request)) };
  }

  @Route(putHintCheckRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:edit', installationAiSettings)
  async putCheck(
    @Req() request: FastifyRequest,
    @Param('checkId', checkPipe) checkId: string,
    @Body(new ZodValidationPipe(updateHintCheckRequestSchema)) body: UpdateHintCheckRequest,
  ): Promise<{ data: HintCheckResponse[] }> {
    return { data: await this.checks.set(callerOf(request), checkId, body.state) };
  }

  @Route(getHintSettingsRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:view', installationAiSettings)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AssistantSettingsResponse> {
    return tagged(reply, await this.settings.get(callerOf(request)));
  }

  @Route(putHintSettingsRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:edit', installationAiSettings)
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateHintSettingsRequestSchema))
    body: UpdateAssistantSettingsRequest,
  ): Promise<AssistantSettingsResponse> {
    const updated = await this.settings.update(callerOf(request), parseIfMatch(ifMatch), body);
    return tagged(reply, updated);
  }

  @Route(getHintProjectSettingsRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:view', installationAiSettings)
  async getProject(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<HintProjectSettingsResponse> {
    const view = await this.settings.getProject(callerOf(request), projectId);
    return tagged(reply, view as HintProjectSettingsResponse);
  }

  @Route(putHintProjectSettingsRoute)
  @CompanyRoute()
  @RequirePermission('hint_settings:edit', installationAiSettings)
  async putProject(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(updateHintProjectSettingsRequestSchema))
    body: UpdateHintProjectSettingsRequest,
  ): Promise<HintProjectSettingsResponse> {
    const view = await this.settings.updateProject(
      callerOf(request),
      projectId,
      parseIfMatch(ifMatch),
      body,
    );
    return tagged(reply, view as HintProjectSettingsResponse);
  }
}
