import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ApprovalPolicy,
  type ApprovalPolicyInput,
  approvalPolicyInputSchema,
  getApprovalPolicyRoute,
  getVariationPriceRoute,
  listVariationCostEntriesRoute,
  putApprovalPolicyRoute,
  putVariationPriceRoute,
  type VariationCostEntryList,
  type VariationPrice,
  type VariationPriceInput,
  variationPriceInputSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import type { ContractCaller } from '../contracts/index.js';
import { type PriceAddress, VariationMoneyService } from './variation-money.service.js';
import { priceNotShown } from './variation.errors.js';
import { variationRequest } from './variation.http.js';

const idPipe = new ZodValidationPipe(z.uuid());
/** Amounts are never cached on the way to the caller. */
const NO_STORE = 'no-store';

const ifMatchOf = (request: FastifyRequest): number | undefined => {
  const header = request.headers['if-match'];
  return header === undefined ? undefined : parseIfMatch(header);
};

function versioned<T extends { readonly rowVersion: number }>(reply: FastifyReply, body: T): T {
  reply.header('cache-control', NO_STORE);
  reply.header('etag', formatRowVersionEtag(body.rowVersion));
  return body;
}

/** The only routes of the module whose bodies carry an amount. */
@Controller()
export class VariationMoneyController {
  constructor(
    @Inject(VariationMoneyService) private readonly money: VariationMoneyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getVariationPriceRoute)
  @AuthorisedInService()
  async price(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('variationId', idPipe) variationId: string,
  ): Promise<VariationPrice> {
    const { caller, scope } = variationRequest(request, projectId);
    const address = { contractId, variationId };
    await this.assertPriceOpens(scope, caller, address);
    const body = await this.database.withScope(scope, (tx) =>
      this.money.price(tx, caller, address),
    );
    return versioned(reply, body);
  }

  @Route(putVariationPriceRoute)
  @AuthorisedInService()
  async setPrice(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('variationId', idPipe) variationId: string,
    @Body(new ZodValidationPipe(variationPriceInputSchema)) body: VariationPriceInput,
  ): Promise<VariationPrice> {
    const { caller, scope } = variationRequest(request, projectId);
    const address = { contractId, variationId };
    await this.assertPriceOpens(scope, caller, address);
    const ifMatch = ifMatchOf(request);
    const stored = await this.database.withScope(scope, (tx) =>
      this.money.setPrice(tx, caller, address, body, ifMatch),
    );
    return versioned(reply, stored);
  }

  @Route(listVariationCostEntriesRoute)
  @AuthorisedInService()
  async costEntries(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('variationId', idPipe) variationId: string,
  ): Promise<VariationCostEntryList> {
    const { caller, scope } = variationRequest(request, projectId);
    const address = { contractId, variationId };
    await this.assertPriceOpens(scope, caller, address);
    reply.header('cache-control', NO_STORE);
    return this.database.withScope(scope, (tx) => this.money.entries(tx, caller, address));
  }

  @Route(getApprovalPolicyRoute)
  @AuthorisedInService()
  async policy(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<ApprovalPolicy> {
    const { caller, scope } = variationRequest(request, projectId);
    await this.assertPolicyOpens(scope, caller, contractId);
    const body = await this.database.withScope(scope, (tx) =>
      this.money.policy(tx, caller, contractId),
    );
    return versioned(reply, body);
  }

  @Route(putApprovalPolicyRoute)
  @AuthorisedInService()
  async setPolicy(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(approvalPolicyInputSchema)) body: ApprovalPolicyInput,
  ): Promise<ApprovalPolicy> {
    const { caller, scope } = variationRequest(request, projectId);
    await this.assertPolicyOpens(scope, caller, contractId);
    const ifMatch = ifMatchOf(request);
    const stored = await this.database.withScope(scope, (tx) =>
      this.money.setPolicy(tx, caller, contractId, body, ifMatch),
    );
    return versioned(reply, stored);
  }

  /** `403`, on record, for whoever may see the variation and not its price. */
  private async assertPriceOpens(
    scope: RequestScope,
    caller: ContractCaller,
    address: PriceAddress,
  ): Promise<void> {
    const opens = await this.database.withScope(scope, (tx) =>
      this.money.mayOpenPrice(tx, caller, address),
    );
    if (opens) return;
    await this.database.withScope(scope, (tx) =>
      this.money.recordRefusal(tx, caller, 'variation.price_refused', address.variationId),
    );
    throw priceNotShown();
  }

  private async assertPolicyOpens(
    scope: RequestScope,
    caller: ContractCaller,
    contractId: string,
  ): Promise<void> {
    const opens = await this.database.withScope(scope, (tx) =>
      this.money.mayOpenPolicy(tx, caller, contractId),
    );
    if (opens) return;
    await this.database.withScope(scope, (tx) =>
      this.money.recordRefusal(tx, caller, 'approval_policy.refused', contractId),
    );
    throw priceNotShown();
  }
}
