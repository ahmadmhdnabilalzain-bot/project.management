import {
  cancelDeliveryRequestSchema,
  cancelDeliveryRoute,
  type CancelDeliveryRequest,
  createDeliveryRequestSchema,
  createDeliveryRoute,
  type CreateDeliveryRequest,
  type Delivery,
  type DeliveryChoices,
  type DeliveryList,
  disposeDeliveryLineRoute,
  disposeLineRequestSchema,
  type DisposeLineRequest,
  getInspectionChoicesForLineRoute,
  type InspectionChoiceList,
  linkInspectionRequestSchema,
  type LinkInspectionRequest,
  linkLineInspectionRoute,
  getDeliveryChoicesRoute,
  getDeliveryRoute,
  listDeliveriesQuerySchema,
  listDeliveriesRoute,
  type ListDeliveriesQuery,
  putDeliveryRequestSchema,
  putDeliveryRoute,
  type PutDeliveryRequest,
  receiveDeliveryRequestSchema,
  receiveDeliveryRoute,
  type ReceiveDeliveryRequest,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { type DeliveryCaller, deliveryResource } from './delivery.access.js';
import { deliveryForbidden } from './delivery.errors.js';
import { type DeliveryChange, DeliveryService } from './delivery.service.js';
import { LineInspectionService } from './line-inspection.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('deliveries', 'createdAt desc,id desc');

/** The route asks the right anywhere in the project; the service narrows to the delivery. */
const deliveryRoute: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : deliveryResource(principal, projectId.data);
};
const requires = (permission: Permission) => RequirePermission(permission, deliveryRoute);

@Controller()
export class DeliveryController {
  constructor(
    @Inject(DeliveryService) private readonly service: DeliveryService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(LineInspectionService) private readonly lines: LineInspectionService,
  ) {}

  @Route(listDeliveriesRoute)
  @requires('delivery:view')
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listDeliveriesQuerySchema)) query: ListDeliveriesQuery,
  ): Promise<DeliveryList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getDeliveryChoicesRoute)
  @requires('delivery:view')
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<DeliveryChoices> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.service.choices(tx, caller));
  }

  @Route(getDeliveryRoute)
  @requires('delivery:view')
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
  ): Promise<Delivery> {
    const { caller, scope } = this.callerOf(request, projectId);
    const delivery = await this.database.withScope(scope, (tx) =>
      this.service.get(tx, caller, deliveryId),
    );
    return this.tagged(reply, delivery);
  }

  @Route(createDeliveryRoute)
  @requires('delivery:create')
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createDeliveryRequestSchema)) body: CreateDeliveryRequest,
  ): Promise<Delivery> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const key = parseIdempotencyKey(Array.isArray(header) ? header[0] : header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createDeliveryRoute.path,
          pathParams: { projectId },
          body,
        }),
      },
      async (tx) => {
        const id = await this.service.create(tx, caller, body);
        const delivery = await this.service.get(tx, caller, id);
        return {
          status: 201,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(delivery.rowVersion),
          },
          body: delivery,
        };
      },
      // Asked before a stored answer is replayed, so that a key outlives no right.
      () => {
        this.service.assertMayCreate(caller);
        return Promise.resolve();
      },
    );
    reply.status(response.status);
    void reply.headers(response.headers);
    if (replayed) void reply.header('idempotent-replayed', 'true');
    return response.body as Delivery;
  }

  @Route(putDeliveryRoute)
  @requires('delivery:edit')
  replace(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Body(new ZodValidationPipe(putDeliveryRequestSchema)) body: PutDeliveryRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.service.replace(tx, at.caller, at.change, body),
    );
  }

  @Route(receiveDeliveryRoute)
  @HttpCode(200)
  @requires('delivery:edit')
  receive(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Body(new ZodValidationPipe(receiveDeliveryRequestSchema)) body: ReceiveDeliveryRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.service.receive(tx, at.caller, at.change, body),
    );
  }

  @Route(cancelDeliveryRoute)
  @HttpCode(200)
  @requires('delivery:edit')
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Body(new ZodValidationPipe(cancelDeliveryRequestSchema)) body: CancelDeliveryRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.service.cancel(tx, at.caller, at.change, body),
    );
  }

  @Route(getInspectionChoicesForLineRoute)
  @requires('delivery:edit')
  inspectionChoices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
  ): Promise<InspectionChoiceList> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) =>
      this.lines.choices(tx, caller, deliveryId, lineId),
    );
  }

  @Route(linkLineInspectionRoute)
  @requires('delivery:edit')
  linkInspection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
    @Body(new ZodValidationPipe(linkInspectionRequestSchema)) body: LinkInspectionRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.lines.link(tx, at.caller, { ...at.change, lineId }, body),
    );
  }

  @Route(disposeDeliveryLineRoute)
  @HttpCode(200)
  @requires('delivery:edit')
  disposeLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deliveryId', idPipe) deliveryId: string,
    @Param('lineId', idPipe) lineId: string,
    @Body(new ZodValidationPipe(disposeLineRequestSchema)) body: DisposeLineRequest,
  ): Promise<Delivery> {
    return this.change({ request, reply, projectId, deliveryId }, (tx, at) =>
      this.lines.dispose(tx, at.caller, { ...at.change, lineId }, body),
    );
  }

  /** A write to one delivery at the version the caller read, answered with what it became. */
  private async change(
    {
      request,
      reply,
      projectId,
      deliveryId,
    }: {
      readonly request: FastifyRequest;
      readonly reply: FastifyReply;
      readonly projectId: string;
      readonly deliveryId: string;
    },
    write: (
      tx: TenantTransaction,
      at: { readonly caller: DeliveryCaller; readonly change: DeliveryChange },
    ) => Promise<void>,
  ): Promise<Delivery> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const delivery = await this.database.withScope(scope, async (tx) => {
      await write(tx, { caller, change: { id: deliveryId, expectedRowVersion } });
      return this.service.get(tx, caller, deliveryId);
    });
    return this.tagged(reply, delivery);
  }

  private tagged(reply: FastifyReply, delivery: Delivery): Delivery {
    reply.header('etag', formatRowVersionEtag(delivery.rowVersion));
    return delivery;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw deliveryForbidden();
    const caller: DeliveryCaller = { principal, projectId };
    return { caller, scope };
  }
}
