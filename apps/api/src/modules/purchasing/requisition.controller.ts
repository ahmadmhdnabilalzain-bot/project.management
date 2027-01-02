import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { RequisitionService } from './requisition.service.js';
import { purchasingResource } from './purchasing.actor.js';
import {
  idSchema,
  type ListQuery,
  listQuerySchema,
  noBodySchema,
  REQUISITIONS_PATH,
  type RequisitionDetail,
  type RequisitionInput,
  requisitionRoutes,
  requisitionSchema,
  reasonSchema,
} from './purchasing.contract.js';
import { buyerOf, PurchasingGateway } from './purchasing.http.js';
import type { RequisitionStep } from './purchasing.rules.js';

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
export class RequisitionController {
  constructor(
    @Inject(RequisitionService) private readonly service: RequisitionService,
    @Inject(PurchasingGateway) private readonly gateway: PurchasingGateway,
  ) {}

  @Route(requisitionRoutes.list)
  @RequirePermission('mr:view', purchasingResource)
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listQuerySchema)) query: ListQuery,
  ) {
    const at = { name: 'purchasing.requisitions', path: REQUISITIONS_PATH };
    return this.gateway.list(buyerOf(request, projectId), reply, at, query, (tx, limit, after) =>
      this.service.list(tx, limit, after),
    );
  }

  @Route(requisitionRoutes.get)
  @RequirePermission('mr:view', purchasingResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
  ): Promise<RequisitionDetail> {
    const buyer = buyerOf(request, projectId);
    const found = await this.gateway.scoped(buyer, (tx) => this.service.get(tx, id));
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(requisitionRoutes.create)
  @RequirePermission('mr:create', purchasingResource)
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(requisitionSchema)) body: RequisitionInput,
  ): Promise<RequisitionDetail> {
    const buyer = buyerOf(request, projectId);
    const command = { route: requisitionRoutes.create, status: 201 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.create(tx, buyer, body),
    );
  }

  @Route(requisitionRoutes.change)
  @RequirePermission('mr:create', purchasingResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(requisitionSchema)) body: RequisitionInput,
  ): Promise<RequisitionDetail> {
    const buyer = buyerOf(request, projectId);
    const expected = parseIfMatch(ifMatch);
    const changed = await this.gateway.scoped(buyer, (tx) =>
      this.service.change(tx, buyer, id, expected, body),
    );
    reply.header('etag', formatRowVersionEtag(changed.rowVersion));
    return changed;
  }

  @Route(requisitionRoutes.submit)
  @RequirePermission('mr:submit', purchasingResource)
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<RequisitionDetail> {
    return this.step(request, reply, requisitionRoutes.submit, 'submit', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
    });
  }

  @Route(requisitionRoutes.approve)
  @RequirePermission('mr:approve', purchasingResource)
  approve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(noBodySchema)) _body: unknown,
  ): Promise<RequisitionDetail> {
    return this.step(request, reply, requisitionRoutes.approve, 'approve', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
    });
  }

  @Route(requisitionRoutes.sendBack)
  @RequirePermission('mr:approve', purchasingResource)
  sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<RequisitionDetail> {
    return this.step(request, reply, requisitionRoutes.sendBack, 'return', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
      reason,
    });
  }

  @Route(requisitionRoutes.cancel)
  @RequirePermission('mr:create', purchasingResource)
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<RequisitionDetail> {
    return this.step(request, reply, requisitionRoutes.cancel, 'cancel', {
      projectId,
      id,
      expected: parseIfMatch(ifMatch),
      reason,
    });
  }

  @Route(requisitionRoutes.close)
  @RequirePermission('mr:close', purchasingResource)
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('recordId', idPipe) id: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(reasonSchema)) { reason }: Reason,
  ): Promise<RequisitionDetail> {
    return this.step(request, reply, requisitionRoutes.close, 'close', {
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
    step: RequisitionStep,
    { projectId, id, ...at }: At,
  ): Promise<RequisitionDetail> {
    const buyer = buyerOf(request, projectId);
    const command = { route, pathParams: { recordId: id }, status: 200 as const };
    return this.gateway.once(buyer, request, reply, command, (tx) =>
      this.service.take(tx, buyer, step, { id, ...at }),
    );
  }
}
