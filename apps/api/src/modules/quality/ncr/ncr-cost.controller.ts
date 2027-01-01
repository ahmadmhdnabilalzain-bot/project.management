import {
  getNcrCostRoute,
  ncrCostRequestSchema,
  ncrNoContractDecisionRequestSchema,
  putNcrCostRoute,
  putNcrNoContractDecisionRoute,
  type NcrCost,
  type NcrCostRequest,
  type NcrDetail,
  type NcrNoContractDecisionRequest,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { inspectionRoute as onProject } from '../inspections/inspection.resource.js';
import { NcrCostService, type SeatedCaller } from './ncr-cost.service.js';
import { callerOf } from './ncr.actions.js';
import type { NcrChange } from './ncr.changes.js';
import { ncrForbidden } from './ncr.errors.js';
import { NcrReads } from './ncr.read.js';

const idPipe = new ZodValidationPipe(z.uuid());

type Decide = (
  tx: TenantTransaction,
  change: NcrChange & { readonly caller: SeatedCaller },
) => Promise<void>;

/**
 * The cost of a report. Writes are `PUT` under `If-Match` and keep no idempotency record: a stored
 * fingerprint of a body with a small amount in it could be guessed.
 */
@Controller()
export class NcrCostController {
  constructor(
    @Inject(NcrCostService) private readonly costs: NcrCostService,
    @Inject(NcrReads) private readonly reads: NcrReads,
    @Inject(Database) private readonly database: Database,
  ) {}

  // Guarded by `ncr:view`: whoever may not read the amount is told there is none.
  @Route(getNcrCostRoute)
  @RequirePermission('ncr:view', onProject('ncr:view'))
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
  ): Promise<NcrCost> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.costs.read(tx, caller, ncrId));
  }

  @Route(putNcrCostRoute)
  @RequirePermission('ncr:decide_cost', onProject('ncr:decide_cost'))
  decide(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrCostRequestSchema)) body: NcrCostRequest,
  ): Promise<NcrDetail> {
    return this.write({ request, reply, projectId, ncrId }, (tx, change) =>
      this.costs.decide(tx, change, body),
    );
  }

  @Route(putNcrNoContractDecisionRoute)
  @RequirePermission('ncr:decide_cost', onProject('ncr:decide_cost'))
  decideWithoutContract(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('ncrId', idPipe) ncrId: string,
    @Body(new ZodValidationPipe(ncrNoContractDecisionRequestSchema))
    body: NcrNoContractDecisionRequest,
  ): Promise<NcrDetail> {
    return this.write({ request, reply, projectId, ncrId }, (tx, change) =>
      this.costs.decideWithoutContract(tx, change, body),
    );
  }

  private async write(
    {
      request,
      reply,
      projectId,
      ncrId,
    }: { request: FastifyRequest; reply: FastifyReply; projectId: string; ncrId: string },
    decide: Decide,
  ): Promise<NcrDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const { participantId } = scope;
    if (participantId === undefined) throw ncrForbidden();
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await decide(tx, { caller: { ...caller, participantId }, id: ncrId, expectedRowVersion });
      return this.reads.detail(tx, caller, ncrId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }
}
