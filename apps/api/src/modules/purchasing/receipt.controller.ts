import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { OrderService } from './order.service.js';
import { type Buyer, purchasingResource } from './purchasing.actor.js';
import {
  idSchema,
  type LinkReceipt,
  linkReceiptSchema,
  type OrderDetail,
  orderRoutes,
  type UnlinkReceipt,
  unlinkReceiptSchema,
} from './purchasing.contract.js';
import { buyerOf, PurchasingGateway } from './purchasing.http.js';
import { Receipts } from './receipts.js';

const idPipe = new ZodValidationPipe(idSchema);

/** Receipt against an order (PU-7). The order itself does not change, so there is no If-Match. */
@Controller()
export class ReceiptController {
  constructor(
    @Inject(Receipts) private readonly receipts: Receipts,
    @Inject(OrderService) private readonly orders: OrderService,
    @Inject(PurchasingGateway) private readonly gateway: PurchasingGateway,
  ) {}

  @Route(orderRoutes.linkReceipt)
  @RequirePermission('grn:create', purchasingResource)
  link(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Body(new ZodValidationPipe(linkReceiptSchema)) body: LinkReceipt,
  ): Promise<OrderDetail> {
    const at = { buyer: buyerOf(request, projectId), route: orderRoutes.linkReceipt, id };
    return this.run(request, reply, at, (tx) => this.receipts.link(tx, at.buyer, id, body));
  }

  @Route(orderRoutes.unlinkReceipt)
  @RequirePermission('grn:create', purchasingResource)
  unlink(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Body(new ZodValidationPipe(unlinkReceiptSchema)) body: UnlinkReceipt,
  ): Promise<OrderDetail> {
    const at = { buyer: buyerOf(request, projectId), route: orderRoutes.unlinkReceipt, id };
    return this.run(request, reply, at, (tx) => this.receipts.unlink(tx, at.buyer, id, body));
  }

  private run(
    request: FastifyRequest,
    reply: FastifyReply,
    { buyer, route, id }: { buyer: Buyer; route: RouteContract; id: string },
    write: (tx: TenantTransaction) => Promise<void>,
  ): Promise<OrderDetail> {
    const command = { route, pathParams: { recordId: id }, status: 200 as const };
    return this.gateway.once(buyer, request, reply, command, async (tx) => {
      await write(tx);
      return this.orders.get(tx, buyer, id);
    });
  }
}
