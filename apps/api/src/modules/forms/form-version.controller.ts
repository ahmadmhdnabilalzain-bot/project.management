import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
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
import { FormVersionService, type StatusAction } from './form-version.service.js';
import { actorOf } from './request-actor.js';

const idPipe = new ZodValidationPipe(versionIdParamSchema);
const reasonPipe = new ZodValidationPipe(versionReasonRequestSchema);

interface Services {
  readonly versions: FormVersionService;
  readonly idempotency: IdempotencyService;
}

/** At most once per `Idempotency-Key`; a repeat is answered with the version as it now is. */
async function changeStatus(
  { versions, idempotency }: Services,
  request: FastifyRequest,
  reply: FastifyReply,
  action: StatusAction,
  versionId: string,
  body: VersionReasonRequest,
): Promise<FormVersionResponse> {
  const actor = actorOf(request);
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const route = action === 'retire' ? retireVersionRoute : revokeVersionRoute;
  const result = await idempotency.execute(
    {
      tenantId: actor.tenantId,
      userId: actor.userId,
      key,
      scope: { tenantId: actor.tenantId, partyOrgId: actor.orgId },
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: route.path,
        pathParams: { versionId },
        body,
      }),
    },
    async (tx) => {
      await versions.changeStatusIn(tx, actor, versionId, action, body.reason);
      // The id only: a whole version, document included, does not fit the store.
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: { id: versionId },
      };
    },
  );
  const version = await versions.get(actor, versionId);
  if (result.replayed) void reply.header('idempotent-replayed', 'true');
  else versions.logStatusChange(versionId, version.status);
  return version;
}

/** HTTP transport for published form versions. */
@Controller()
export class FormVersionController {
  constructor(
    @Inject(FormVersionService) readonly versions: FormVersionService,
    @Inject(IdempotencyService) readonly idempotency: IdempotencyService,
  ) {}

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
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('versionId', idPipe) versionId: string,
    @Body(reasonPipe) body: VersionReasonRequest,
  ): Promise<FormVersionResponse> {
    return changeStatus(this, request, reply, 'retire', versionId, body);
  }

  @Route(revokeVersionRoute)
  @CompanyRoute()
  @HttpCode(200)
  @RequirePermission('form_template:retire', versionResource)
  revoke(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('versionId', idPipe) versionId: string,
    @Body(reasonPipe) body: VersionReasonRequest,
  ): Promise<FormVersionResponse> {
    return changeStatus(this, request, reply, 'revoke', versionId, body);
  }
}
