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
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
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
import {
  callerOf,
  changeDelivery,
  type DeliveryRequest,
  type DeliveryWrite,
  idPipe,
  requires,
  tagged,
} from './delivery.http.js';
import { DeliveryService } from './delivery.service.js';

const CURSOR = instantList('deliveries', 'createdAt desc,id desc');

@Controller()
export class DeliveryController {
  constructor(
    @Inject(DeliveryService) private readonly service: DeliveryService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listDeliveriesRoute)
  @requires('delivery:view')
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listDeliveriesQuerySchema)) query: ListDeliveriesQuery,
  ): Promise<DeliveryList> {
    const { caller, scope } = callerOf(request, projectId);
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
    const { caller, scope } = callerOf(request, projectId);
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
    const { caller, scope } = callerOf(request, projectId);
    const delivery = await this.database.withScope(scope, (tx) =>
      this.service.get(tx, caller, deliveryId),
    );
    return tagged(reply, delivery);
  }

  @Route(createDeliveryRoute)
  @requires('delivery:create')
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createDeliveryRequestSchema)) body: CreateDeliveryRequest,
  ): Promise<Delivery> {
    const { caller, scope } = callerOf(request, projectId);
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

  private change(at: DeliveryRequest, write: DeliveryWrite): Promise<Delivery> {
    return changeDelivery(this.database, this.service, at, write);
  }
}
