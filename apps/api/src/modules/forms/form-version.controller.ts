import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { versionResource } from './form-template.resource.js';
import {
  type FormVersionResponse,
  getVersionRoute,
  retireVersionRoute,
  revokeVersionRoute,
  versionIdParamSchema,
  type VersionReasonRequest,
  versionReasonRequestSchema,
} from './form-version.contract.js';
import { FormVersionService } from './form-version.service.js';
import { actorOf } from './request-actor.js';

const idPipe = new ZodValidationPipe(versionIdParamSchema);
const reasonPipe = new ZodValidationPipe(versionReasonRequestSchema);

/** HTTP transport for published form versions. */
@Controller()
export class FormVersionController {
  constructor(@Inject(FormVersionService) private readonly versions: FormVersionService) {}

  @Route(getVersionRoute)
  @CompanyRoute()
  @RequirePermission('form_template:view', versionResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('versionId', idPipe) versionId: string,
  ): Promise<FormVersionResponse> {
    const version = await this.versions.get(actorOf(request), versionId);
    void reply.header('etag', `"${version.documentSha256}"`);
    return version;
  }

  @Route(retireVersionRoute)
  @CompanyRoute()
  @HttpCode(200)
  @RequirePermission('form_template:retire', versionResource)
  retire(
    @Req() request: FastifyRequest,
    @Param('versionId', idPipe) versionId: string,
    @Body(reasonPipe) body: VersionReasonRequest,
  ): Promise<FormVersionResponse> {
    return this.versions.changeStatus(actorOf(request), versionId, 'retire', body.reason);
  }

  @Route(revokeVersionRoute)
  @CompanyRoute()
  @HttpCode(200)
  @RequirePermission('form_template:retire', versionResource)
  revoke(
    @Req() request: FastifyRequest,
    @Param('versionId', idPipe) versionId: string,
    @Body(reasonPipe) body: VersionReasonRequest,
  ): Promise<FormVersionResponse> {
    return this.versions.changeStatus(actorOf(request), versionId, 'revoke', body.reason);
  }
}
