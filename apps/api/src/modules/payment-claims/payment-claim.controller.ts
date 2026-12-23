import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  changePaymentClaimDueRoute,
  changePaymentClaimDueSchema,
  type ChangePaymentClaimDue,
  createPaymentClaimRoute,
  createPaymentClaimSchema,
  type CreatePaymentClaim,
  getPaymentClaimAmountRoute,
  getPaymentClaimRoute,
  listPaymentClaimsRoute,
  type PaymentClaimActionInput,
  paymentClaimActionSchema,
  type PaymentClaimAmount,
  paymentClaimAmountInputSchema,
  type PaymentClaimAmountInput,
  type PaymentClaimDetail,
  type PaymentClaimList,
  putPaymentClaimAmountRoute,
  takePaymentClaimStepRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PaymentClaimAmountService } from './payment-claim-amount.service.js';
import { type ClaimCommandResult, PaymentClaimCommands } from './payment-claim.commands.js';
import type { ClaimCaller } from './payment-claim.decisions.js';
import { claimForbidden, claimNotFound } from './payment-claim.errors.js';
import { PaymentClaimService } from './payment-claim.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Amounts are never cached on the way to the caller. */
const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
function claimRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: ClaimCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw claimNotFound();
  if (scope.projectId !== projectId) throw claimNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

function send(reply: FastifyReply, { response, replayed }: ClaimCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}

/** Each permission depends on the company's place on the contract, so the services decide. */
@Controller()
export class PaymentClaimController {
  constructor(
    @Inject(PaymentClaimService) private readonly claims: PaymentClaimService,
    @Inject(PaymentClaimCommands) private readonly commands: PaymentClaimCommands,
    @Inject(PaymentClaimAmountService) private readonly amounts: PaymentClaimAmountService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listPaymentClaimsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PaymentClaimList> {
    const { caller, scope } = claimRequest(request, projectId);
    return { items: await this.database.withScope(scope, (tx) => this.claims.list(tx, caller)) };
  }

  @Route(createPaymentClaimRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createPaymentClaimSchema)) body: CreatePaymentClaim,
  ): Promise<unknown> {
    const command = { ...claimRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.create(command, body));
  }

  @Route(getPaymentClaimRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('claimId', idPipe) claimId: string,
  ): Promise<PaymentClaimDetail> {
    const { caller, scope } = claimRequest(request, projectId);
    const claim = await this.database.withScope(scope, (tx) =>
      this.claims.get(tx, caller, claimId),
    );
    reply.header('etag', formatRowVersionEtag(claim.rowVersion));
    return claim;
  }

  @Route(takePaymentClaimStepRoute)
  @AuthorisedInService()
  async act(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('claimId', idPipe) claimId: string,
    @Body(new ZodValidationPipe(paymentClaimActionSchema)) body: PaymentClaimActionInput,
  ): Promise<unknown> {
    const command = { ...claimRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.act(command, claimId, body));
  }

  @Route(changePaymentClaimDueRoute)
  @AuthorisedInService()
  async changeDue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('claimId', idPipe) claimId: string,
    @Body(new ZodValidationPipe(changePaymentClaimDueSchema)) body: ChangePaymentClaimDue,
  ): Promise<PaymentClaimDetail> {
    const { caller, scope } = claimRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const claim = await this.database.withScope(scope, (tx) =>
      this.claims.changeDue(tx, caller, claimId, body, ifMatch),
    );
    reply.header('etag', formatRowVersionEtag(claim.rowVersion));
    return claim;
  }

  @Route(getPaymentClaimAmountRoute)
  @AuthorisedInService()
  async amount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('claimId', idPipe) claimId: string,
  ): Promise<PaymentClaimAmount> {
    const { caller, scope } = claimRequest(request, projectId);
    await this.assertOpens(scope, caller, claimId);
    const amount = await this.database.withScope(scope, (tx) =>
      this.amounts.read(tx, caller, claimId),
    );
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(amount.rowVersion));
    return amount;
  }

  @Route(putPaymentClaimAmountRoute)
  @AuthorisedInService()
  async setAmount(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('claimId', idPipe) claimId: string,
    @Body(new ZodValidationPipe(paymentClaimAmountInputSchema)) body: PaymentClaimAmountInput,
  ): Promise<void> {
    const { caller, scope } = claimRequest(request, projectId);
    await this.assertOpens(scope, caller, claimId);
    const header = request.headers['if-match'];
    const ifMatch = header === undefined ? undefined : parseIfMatch(header);
    const version = await this.database.withScope(scope, (tx) =>
      this.amounts.write(tx, caller, claimId, body, ifMatch),
    );
    reply.status(204);
    reply.header('etag', formatRowVersionEtag(version));
  }

  /** `403`, on record, for a company that sees the claim and may not open its amount. */
  private async assertOpens(
    scope: RequestScope,
    caller: ClaimCaller,
    claimId: string,
  ): Promise<void> {
    const opens = await this.database.withScope(scope, (tx) =>
      this.amounts.mayOpen(tx, caller, claimId),
    );
    if (opens) return;
    await this.database.withScope(scope, (tx) => this.amounts.recordRefusal(tx, caller, claimId));
    throw claimForbidden();
  }
}
