import { Body, Controller, Headers, Inject, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { callerOf } from './caller.js';
import { ComplianceSettingsService } from './compliance-settings.service.js';
import {
  type PutSettings,
  putSettingsSchema,
  type SettingsResponse,
} from './staff-documents.contract.js';
import { readReference, writeTenantSettings } from './staff-documents.resources.js';
import { getSettingsRoute, putSettingsRoute } from './staff-documents.routes.js';

/** HTTP transport for the tenant's alert defaults. */
@Controller()
export class ComplianceSettingsController {
  constructor(
    @Inject(ComplianceSettingsService) private readonly service: ComplianceSettingsService,
  ) {}

  @Route(getSettingsRoute)
  @CompanyRoute()
  @RequirePermission('compliance_settings:view', readReference)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<SettingsResponse> {
    const settings = await this.service.get(callerOf(request));
    reply.header('etag', formatRowVersionEtag(settings.rowVersion));
    return settings;
  }

  @Route(putSettingsRoute)
  @CompanyRoute()
  @RequirePermission('compliance_settings:edit', writeTenantSettings)
  async replace(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(putSettingsSchema)) body: PutSettings,
  ): Promise<SettingsResponse> {
    const settings = await this.service.replace(callerOf(request), parseIfMatch(ifMatch), body);
    reply.header('etag', formatRowVersionEtag(settings.rowVersion));
    return settings;
  }
}
