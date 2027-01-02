import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AssistantProjectSettingsResponse,
  type AssistantSettingsResponse,
  getAssistantProjectSettingsRoute,
  getAssistantSettingsRoute,
  PROBLEM_CODES,
  putAssistantProjectSettingsRoute,
  putAssistantSettingsRoute,
  type UpdateAssistantProjectSettingsRequest,
  updateAssistantProjectSettingsRequestSchema,
  type UpdateAssistantSettingsRequest,
  updateAssistantSettingsRequestSchema,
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
import { installationAiSettings } from '../assistant.resources.js';
import { AssistantSettingsService, type SettingsCaller } from './settings.service.js';

const projectPipe = new ZodValidationPipe(z.uuid());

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

/**
 * HTTP transport of the AI switches (design §6.2). The switches are the host administrator's, a
 * role of the company and not of a seat, so all four are company routes.
 */
@Controller()
export class AssistantSettingsController {
  constructor(
    @Inject(AssistantSettingsService) private readonly settings: AssistantSettingsService,
  ) {}

  @Route(getAssistantSettingsRoute)
  @CompanyRoute()
  @RequirePermission('ai_settings:view', installationAiSettings)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<AssistantSettingsResponse> {
    return tagged(reply, await this.settings.get(callerOf(request)));
  }

  @Route(putAssistantSettingsRoute)
  @CompanyRoute()
  @RequirePermission('ai_settings:edit', installationAiSettings)
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateAssistantSettingsRequestSchema))
    body: UpdateAssistantSettingsRequest,
  ): Promise<AssistantSettingsResponse> {
    const updated = await this.settings.update(callerOf(request), parseIfMatch(ifMatch), body);
    return tagged(reply, updated);
  }

  @Route(getAssistantProjectSettingsRoute)
  @CompanyRoute()
  @RequirePermission('ai_settings:view', installationAiSettings)
  async getProject(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
  ): Promise<AssistantProjectSettingsResponse> {
    return tagged(reply, await this.settings.getProject(callerOf(request), projectId));
  }

  @Route(putAssistantProjectSettingsRoute)
  @CompanyRoute()
  @RequirePermission('ai_settings:edit', installationAiSettings)
  async putProject(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Param('projectId', projectPipe) projectId: string,
    @Body(new ZodValidationPipe(updateAssistantProjectSettingsRequestSchema))
    body: UpdateAssistantProjectSettingsRequest,
  ): Promise<AssistantProjectSettingsResponse> {
    const updated = await this.settings.updateProject(
      callerOf(request),
      projectId,
      parseIfMatch(ifMatch),
      { enabled: body.enabled },
    );
    return tagged(reply, updated);
  }
}
