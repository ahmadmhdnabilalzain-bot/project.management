import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type HintProjectSettingsResponse,
  type AssistantSettingsResponse,
  getHintProjectSettingsRoute,
  getHintSettingsRoute,
  PROBLEM_CODES,
  putHintProjectSettingsRoute,
  putHintSettingsRoute,
  type UpdateHintProjectSettingsRequest,
  updateHintProjectSettingsRequestSchema,
  type UpdateAssistantSettingsRequest,
  updateAssistantSettingsRequestSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  CompanyRoute,
  getRequestPrincipal,
  RequirePermission,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { installationAiSettings } from '../assistant/assistant.resources.js';
import type {
  AssistantSettingsService,
  SettingsCaller,
} from '../assistant/settings/settings.service.js';
import { HintSwitchService } from './hint-switch.service.js';

/** The installation's hint settings: the shared settings service, for the feature `hints`. */
export const HINT_SETTINGS = Symbol('HINT_SETTINGS');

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
 * HTTP transport of the hint switches (design `docs/design/ai-review-hints.md` §5.2). Like the
 * assistant's they are the host administrator's, so all four are company routes.
 */
@Controller()
export class HintSettingsController {
  constructor(
    @Inject(HINT_SETTINGS) private readonly settings: AssistantSettingsService,
    @Inject(HintSwitchService) private readonly switches: HintSwitchService,
  ) {}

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
    @Body(new ZodValidationPipe(updateAssistantSettingsRequestSchema))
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
    return tagged(reply, await this.switches.get(callerOf(request), projectId));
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
    const version = parseIfMatch(ifMatch);
    const updated = await this.switches.update(callerOf(request), projectId, version, body);
    return tagged(reply, updated);
  }
}
