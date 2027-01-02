import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type DeviationCost,
  type DeviationCostInput,
  deviationCostInputSchema,
  getDeviationCostRoute,
  putDeviationCostRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { ContractCaller } from '../../contracts/index.js';
import { priceNotShown } from '../variation.errors.js';
import { variationRequest } from '../variation.http.js';
import { type CostAddress, DeviationCostService } from './deviation-cost.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Amounts are never cached on the way to the caller. */
function versioned(reply: FastifyReply, body: DeviationCost): DeviationCost {
  reply.header('cache-control', 'no-store');
  reply.header('etag', formatRowVersionEtag(body.rowVersion));
  return body;
}

/** The only routes of the deviation register whose bodies carry an amount. */
@Controller()
export class DeviationCostController {
  constructor(
    @Inject(DeviationCostService) private readonly costs: DeviationCostService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getDeviationCostRoute)
  @AuthorisedInService()
  async read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('deviationId', idPipe) deviationId: string,
  ): Promise<DeviationCost> {
    const { caller, scope } = variationRequest(request, projectId);
    const address = { contractId, deviationId };
    await this.assertOpens(scope, caller, address);
    const body = await this.database.withScope(scope, (tx) => this.costs.read(tx, caller, address));
    return versioned(reply, body);
  }

  @Route(putDeviationCostRoute)
  @AuthorisedInService()
  async put(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('deviationId', idPipe) deviationId: string,
    @Body(new ZodValidationPipe(deviationCostInputSchema)) body: DeviationCostInput,
  ): Promise<DeviationCost> {
    const { caller, scope } = variationRequest(request, projectId);
    const address = { contractId, deviationId };
    await this.assertOpens(scope, caller, address);
    const header = request.headers['if-match'];
    const ifMatch = header === undefined ? undefined : parseIfMatch(header);
    const stored = await this.database.withScope(scope, (tx) =>
      this.costs.put(tx, caller, address, body, ifMatch),
    );
    return versioned(reply, stored);
  }

  private async assertOpens(
    scope: RequestScope,
    caller: ContractCaller,
    address: CostAddress,
  ): Promise<void> {
    const opens = await this.database.withScope(scope, (tx) =>
      this.costs.mayOpen(tx, caller, address),
    );
    if (opens) return;
    await this.database.withScope(scope, (tx) =>
      this.costs.recordRefusal(tx, caller, address.deviationId),
    );
    throw priceNotShown();
  }
}
