import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createModelLinkRoute,
  createModelLinkSchema,
  type CreateModelLink,
  listModelLinksQuerySchema,
  type ListModelLinksQuery,
  listModelLinksRoute,
  type ModelLink,
  type ModelLinkPage,
  PROBLEM_CODES,
  removeModelLinkRoute,
} from '@pm/contracts';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { PinViewer } from '../../../platform/pins/pin-sources.js';
import { pinResource } from '../pins/pins.resource.js';
import { registerResource } from '../register/drawing.resource.js';
import { ModelLinkService } from './model-links.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function callerOf(request: PrincipalRequest, projectId: string): PinViewer {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  return { principal, projectId };
}

const scopeOf = ({ principal, projectId }: PinViewer) => ({
  tenantId: principal.tenantId,
  projectId,
  partyOrgId: principal.orgId,
});

/**
 * HTTP transport of the element links. A link is a pin in a model instead of on a sheet, and asks
 * for the same permissions (design V-1: no new permission).
 */
@Controller()
export class ModelLinkController {
  constructor(
    @Inject(ModelLinkService) private readonly links: ModelLinkService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listModelLinksRoute)
  @RequirePermission('drawing_pin:view', registerResource)
  async list(
    @Req() request: PrincipalRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Query(new ZodValidationPipe(listModelLinksQuerySchema)) query: ListModelLinksQuery,
  ): Promise<ModelLinkPage> {
    const caller = callerOf(request, projectId);
    return this.scoped(caller, (tx) => this.links.list(tx, caller, drawingId, revisionId, query));
  }

  @Route(createModelLinkRoute)
  @RequirePermission('drawing_pin:create', pinResource)
  async create(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) header: string | undefined,
    @Body(new ZodValidationPipe(createModelLinkSchema)) body: CreateModelLink,
  ): Promise<ModelLink> {
    const caller = callerOf(request, projectId);
    const key = parseIdempotencyKey(header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const result = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        scope: scopeOf(caller),
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createModelLinkRoute.path,
          pathParams: { projectId, drawingId, revisionId },
          body,
        }),
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: await this.links.create(tx, caller, drawingId, revisionId, body),
      }),
    );
    void reply.status(201);
    if (result.replayed) void reply.header('idempotent-replayed', 'true');
    return result.response.body as ModelLink;
  }

  @Route(removeModelLinkRoute)
  @RequirePermission('drawing_pin:edit', pinResource)
  async remove(
    @Req() request: PrincipalRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('linkId', idPipe) linkId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ linkId: string }> {
    const caller = callerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    await this.scoped(caller, (tx) => this.links.remove(tx, caller, drawingId, linkId, expected));
    return { linkId };
  }

  private scoped<T>(caller: PinViewer, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.database.withScope(scopeOf(caller), work);
  }
}
