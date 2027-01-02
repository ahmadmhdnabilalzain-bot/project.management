/** HTTP transport of the stamps placed on a drawing revision. */
import {
  drawingStampImageRoute,
  listDrawingStampsRoute,
  placeDrawingStampRoute,
  placeDrawingStampSchema,
  type DrawingStampList,
  type PlaceDrawingStamp,
  PROBLEM_CODES,
} from '@pm/contracts';
import { Body, Controller, Headers, Inject, Param, Req, Res, StreamableFile } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
  RequireStepUp,
} from '../../../platform/authz/index.js';
import { DomainError } from '../../../platform/errors/domain-error.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import { registerResource } from '../register/drawing.resource.js';
import { DrawingStampService, type StampTarget } from './drawing-stamps.service.js';

const id = new ZodValidationPipe(z.uuid());
const CREATED = 201;
/** A stamp speaks for the company: it needs a sign-in of the last five minutes. */
const FRESH_SIGN_IN = { minAcr: 'pm-password', maxAgeSeconds: 300 } as const;

function actorOf(request: PrincipalRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const { tenantId, userId, orgId } = principal;
  return { principal, caller: { tenantId, projectId, userId, orgId } };
}

@Controller()
export class DrawingStampController {
  constructor(
    @Inject(DrawingStampService) private readonly service: DrawingStampService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listDrawingStampsRoute)
  @RequirePermission('drawing:view', registerResource)
  list(
    @Req() request: PrincipalRequest,
    @Param('projectId', id) projectId: string,
    @Param('drawingId', id) drawingId: string,
    @Param('revisionId', id) revisionId: string,
  ): Promise<DrawingStampList> {
    const { caller, principal } = actorOf(request, projectId);
    return this.service.list(caller, principal, { drawingId, revisionId });
  }

  @Route(drawingStampImageRoute)
  @RequirePermission('drawing:view', registerResource)
  async image(
    @Req() request: PrincipalRequest,
    @Param('projectId', id) projectId: string,
    @Param('drawingId', id) drawingId: string,
    @Param('revisionId', id) revisionId: string,
    @Param('stampPlacementId', id) stampPlacementId: string,
  ): Promise<StreamableFile> {
    const { caller, principal } = actorOf(request, projectId);
    const target = { drawingId, revisionId };
    const png = await this.service.image(caller, principal, target, stampPlacementId);
    return new StreamableFile(png, { type: 'image/png', length: png.length });
  }

  @Route(placeDrawingStampRoute)
  @RequirePermission('drawing:view', registerResource)
  @RequireStepUp(FRESH_SIGN_IN)
  async place(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('drawingId', id) drawingId: string,
    @Param('revisionId', id) revisionId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) key: string | undefined,
    @Body(new ZodValidationPipe(placeDrawingStampSchema)) body: PlaceDrawingStamp,
  ): Promise<unknown> {
    const { caller, principal } = actorOf(request, projectId);
    const target: StampTarget = { drawingId, revisionId };
    const { tenantId, userId, orgId } = caller;
    const parsed = parseIdempotencyKey(key, 'required');
    if (parsed === undefined) throw new Error('A required idempotency key is never undefined.');
    const kept = {
      tenantId,
      userId,
      projectId,
      key: parsed,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: placeDrawingStampRoute.path,
        pathParams: { projectId, ...target },
        body,
      }),
      scope: { tenantId, projectId, partyOrgId: orgId },
    };
    // A repeat is answered before the file is read again and before any state is looked at.
    let response = await this.idempotency.replay(kept, () =>
      this.service.authorise(caller, principal, target),
    );
    let replayed = response !== null;
    if (response === null) {
      const place = await this.service.findPlace(caller, principal, target, body);
      ({ response, replayed } = await this.idempotency.execute(kept, async (tx) => ({
        status: CREATED,
        headers: {},
        body: await this.service.place(tx, caller, principal, target, body, place),
      })));
    }
    if (replayed) void reply.header('idempotent-replayed', 'true');
    void reply.status(response.status);
    return response.body;
  }
}
