import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  createPinRoute,
  createPinSchema,
  type CreatePin,
  listRecordPinsQuerySchema,
  listRecordPinsRoute,
  type ListRecordPinsQuery,
  listSheetPinsQuerySchema,
  listSheetPinsRoute,
  type ListSheetPinsQuery,
  type Pin,
  type PinPage,
  PROBLEM_CODES,
  placePinRoute,
  placePinSchema,
  type PlacePin,
  removePinRoute,
} from '@pm/contracts';
import { heldPermissions } from '@pm/policy';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  type PrincipalRequest,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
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
import { registerResource } from '../register/drawing.resource.js';
import { pinResource } from './pins.resource.js';
import { type PinCaller, PinService } from './pins.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function callerOf(request: PrincipalRequest, projectId: string): PinCaller {
  const principal = getRequestPrincipal(request);
  if (principal === undefined) {
    // The guard answers 401 first; this only protects against a route wired without it.
    throw new DomainError(PROBLEM_CODES.unauthorized, 401, 'Authentication is required.');
  }
  const mayEdit = heldPermissions(principal, projectId).includes('drawing_pin:edit');
  return { principal, projectId, mayEdit };
}

const scopeOf = ({ principal, projectId }: PinCaller) => ({
  tenantId: principal.tenantId,
  projectId,
  partyOrgId: principal.orgId,
});

/** HTTP transport of the pins: identify, parse, call, shape. */
@Controller()
export class PinController {
  constructor(
    @Inject(PinService) private readonly pins: PinService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listSheetPinsRoute)
  @RequirePermission('drawing_pin:view', registerResource)
  async onSheet(
    @Req() request: PrincipalRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('revisionId', idPipe) revisionId: string,
    @Query(new ZodValidationPipe(listSheetPinsQuerySchema)) query: ListSheetPinsQuery,
  ): Promise<PinPage> {
    const caller = callerOf(request, projectId);
    return this.scoped(caller, (tx) => this.pins.onSheet(tx, caller, drawingId, revisionId, query));
  }

  @Route(listRecordPinsRoute)
  @RequirePermission('drawing_pin:view', registerResource)
  async ofRecord(
    @Req() request: PrincipalRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listRecordPinsQuerySchema)) query: ListRecordPinsQuery,
  ): Promise<PinPage> {
    const caller = callerOf(request, projectId);
    return this.scoped(caller, (tx) => this.pins.ofRecord(tx, caller, query));
  }

  @Route(createPinRoute)
  @RequirePermission('drawing_pin:create', pinResource)
  async create(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) header: string | undefined,
    @Body(new ZodValidationPipe(createPinSchema)) body: CreatePin,
  ): Promise<Pin> {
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
          routeTemplate: createPinRoute.path,
          pathParams: { projectId, drawingId },
          body,
        }),
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: await this.pins.create(tx, caller, drawingId, body),
      }),
    );
    void reply.status(201);
    if (result.replayed) void reply.header('idempotent-replayed', 'true');
    return result.response.body as Pin;
  }

  @Route(placePinRoute)
  @RequirePermission('drawing_pin:edit', pinResource)
  @HttpCode(200)
  async place(
    @Req() request: PrincipalRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('pinId', idPipe) pinId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(placePinSchema)) body: PlacePin,
  ): Promise<Pin> {
    const caller = callerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    const pin = await this.scoped(caller, (tx) =>
      this.pins.place(tx, caller, drawingId, pinId, body, expected),
    );
    void reply.header('etag', formatRowVersionEtag(pin.rowVersion));
    return pin;
  }

  @Route(removePinRoute)
  @RequirePermission('drawing_pin:edit', pinResource)
  async remove(
    @Req() request: PrincipalRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('drawingId', idPipe) drawingId: string,
    @Param('pinId', idPipe) pinId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<{ pinId: string }> {
    const caller = callerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    await this.scoped(caller, (tx) => this.pins.remove(tx, caller, drawingId, pinId, expected));
    return { pinId };
  }

  private scoped<T>(caller: PinCaller, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.database.withScope(scopeOf(caller), work);
  }
}
