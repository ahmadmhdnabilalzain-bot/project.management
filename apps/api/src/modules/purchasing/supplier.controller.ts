import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { purchasingResource } from './purchasing.actor.js';
import {
  type ChangeSupplier,
  changeSupplierSchema,
  type CreateSupplier,
  createSupplierSchema,
  idSchema,
  type ListQuery,
  listQuerySchema,
  type Supplier,
  supplierRoutes as routes,
  SUPPLIERS_PATH,
} from './purchasing.contract.js';
import { buyerOf, PurchasingGateway } from './purchasing.http.js';
import { SupplierService } from './supplier.service.js';

const idPipe = new ZodValidationPipe(idSchema);

@Controller()
export class SupplierController {
  constructor(
    @Inject(SupplierService) private readonly service: SupplierService,
    @Inject(PurchasingGateway) private readonly gateway: PurchasingGateway,
  ) {}

  @Route(routes.list)
  @RequirePermission('vendor:view', purchasingResource)
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listQuerySchema)) query: ListQuery,
  ) {
    const at = { name: 'purchasing.suppliers', path: SUPPLIERS_PATH };
    return this.gateway.list(buyerOf(request, projectId), reply, at, query, (tx, limit, after) =>
      this.service.list(tx, limit, after),
    );
  }

  @Route(routes.create)
  @RequirePermission('vendor:create', purchasingResource)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createSupplierSchema)) body: CreateSupplier,
  ): Promise<Supplier> {
    const buyer = buyerOf(request, projectId);
    const command = { route: routes.create, status: 201 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.create(tx, buyer, body),
    );
  }

  @Route(routes.change)
  @RequirePermission('vendor:suspend', purchasingResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(changeSupplierSchema)) body: ChangeSupplier,
  ): Promise<Supplier> {
    const buyer = buyerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    const changed = await this.gateway.scoped(buyer, (tx) =>
      this.service.change(tx, buyer, id, expected, body),
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }
}
