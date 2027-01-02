import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { OrderService } from './order.service.js';
import { purchasingResource } from './purchasing.actor.js';
import {
  idSchema,
  type ListQuery,
  listQuerySchema,
  noBodySchema,
  ORDERS_PATH,
  type OrderDetail,
  type OrderInput,
  orderRoutes,
  orderSchema,
  reasonSchema,
  type WaiverInput,
  waiverSchema,
} from './purchasing.contract.js';
import { buyerOf, PurchasingGateway } from './purchasing.http.js';
import type { OrderStep } from './purchasing.rules.js';

const idPipe = new ZodValidationPipe(idSchema);

interface Reason {
  readonly reason: string;
}

interface At {
  readonly projectId: string;
  readonly id: string;
  readonly expected: number;
  readonly reason?: string;
}

@Controller()
export class OrderController {
  constructor(
    @Inject(OrderService) private readonly service: OrderService,
    @Inject(PurchasingGateway) private readonly gateway: PurchasingGateway,
  ) {}

  @Route(orderRoutes.list)
  @RequirePermission('po:view', purchasingResource)
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listQuerySchema)) query: ListQuery,
  ) {
    const at = { name: 'purchasing.orders', path: ORDERS_PATH };
    return this.gateway.list(buyerOf(request, projectId), reply, at, query, (tx, limit, after) =>
      this.service.list(tx, buyerOf(request, projectId), limit, after),
    );
  }

  @Route(orderRoutes.get)
  @RequirePermission('po:view', purchasingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
  ): Promise<OrderDetail> {
    const buyer = buyerOf(request, projectId);
    const found = await this.gateway.scoped(buyer, (tx) => this.service.get(tx, buyer, id));
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(orderRoutes.create)
  @RequirePermission('po:create', purchasingResource)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(orderSchema)) body: OrderInput,
  ): Promise<OrderDetail> {
    const buyer = buyerOf(request, projectId);
    const command = { route: orderRoutes.create, status: 201 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.create(tx, buyer, body),
    );
  }

  @Route(orderRoutes.change)
  @RequirePermission('po:create', purchasingResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(orderSchema)) body: OrderInput,
  ): Promise<OrderDetail> {
    const buyer = buyerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    const changed = await this.gateway.scoped(buyer, (tx) =>
      this.service.change(tx, buyer, id, expected, body),
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }

  @Route(orderRoutes.submit)
  @RequirePermission('po:submit', purchasingResource)
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.submit, 'submit', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
    });
  }

  @Route(orderRoutes.approve)
  @RequirePermission('po:approve', purchasingResource)
  approve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.approve, 'approve', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
    });
  }

  @Route(orderRoutes.sendBack)
  @RequirePermission('po:approve', purchasingResource)
  sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.sendBack, 'return', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
      reason,
    });
  }

  @Route(orderRoutes.cancel)
  @RequirePermission('po:cancel', purchasingResource)
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.cancel, 'cancel', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
      reason,
    });
  }

  @Route(orderRoutes.issue)
  @RequirePermission('po:issue', purchasingResource)
  issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.issue, 'issue', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
    });
  }

  @Route(orderRoutes.waiveMaterial)
  @RequirePermission('po:approve', purchasingResource)
  waiveMaterial(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(waiverSchema)) body: WaiverInput,
  ): Promise<OrderDetail> {
    const buyer = buyerOf(request, projectId);
    const at = { id, expected: parseIfMatch(ifMatch) };
    const route = orderRoutes.waiveMaterial;
    const command = { route, pathParams: { recordId: id }, status: 200 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.waiveMaterial(tx, buyer, at, body),
    );
  }

  @Route(orderRoutes.close)
  @RequirePermission('po:close', purchasingResource)
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<OrderDetail> {
    return this.step(request, reply, orderRoutes.close, 'close', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
      reason,
    });
  }

  private step(
    request: FastifyRequest,
    reply: FastifyReply,
    route: RouteContract,
    step: OrderStep,
    { projectId, id, ...at }: At,
  ): Promise<OrderDetail> {
    const buyer = buyerOf(request, projectId);
    const command = { route, pathParams: { recordId: id }, status: 200 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.take(tx, buyer, step, { id, ...at }),
    );
  }
}
