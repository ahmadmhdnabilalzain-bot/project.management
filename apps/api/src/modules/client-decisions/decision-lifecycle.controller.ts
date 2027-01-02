/** The routes that move a decision on: send, answer, return, withdraw, replace. */
import { Body, Controller, Headers, HttpStatus, Inject, Param, Req, Res } from '@nestjs/common';
import {
  answerDecisionRequestSchema,
  answerDecisionRoute,
  type AnswerDecisionRequest,
  type DecisionDetail,
  returnDecisionRequestSchema,
  returnDecisionRoute,
  type ReturnDecisionRequest,
  submitDecisionRoute,
  supersedeDecisionRequestSchema,
  supersedeDecisionRoute,
  type SupersedeDecisionRequest,
  withdrawDecisionRequestSchema,
  withdrawDecisionRoute,
  type WithdrawDecisionRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../platform/idempotency/index.js';
import { DecisionAnswering } from './decision-answering.service.js';
import { DecisionLifecycle } from './decision-lifecycle.service.js';
import { decisionRouteResource } from './decision.access.js';
import { DecisionCommands } from './decision.commands.js';
import { idPipe, keyedTarget, sendAnswer } from './decision.http.js';

@Controller()
export class DecisionLifecycleController {
  constructor(
    @Inject(DecisionCommands) private readonly commands: DecisionCommands,
    @Inject(DecisionLifecycle) private readonly lifecycle: DecisionLifecycle,
    @Inject(DecisionAnswering) private readonly answering: DecisionAnswering,
  ) {}

  @Route(submitDecisionRoute)
  @RequirePermission('client_decision:submit', decisionRouteResource('client_decision:submit'))
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: submitDecisionRoute.path,
      body: { version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.lifecycle.submit(tx, keyed, version),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }

  @Route(answerDecisionRoute)
  @RequirePermission('client_decision:approve', decisionRouteResource('client_decision:approve'))
  async answer(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(answerDecisionRequestSchema)) body: AnswerDecisionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: answerDecisionRoute.path,
      body: { ...body, version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.answering.answer(tx, keyed, version, body),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }

  @Route(returnDecisionRoute)
  @RequirePermission('client_decision:approve', decisionRouteResource('client_decision:approve'))
  async sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(returnDecisionRequestSchema)) body: ReturnDecisionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: returnDecisionRoute.path,
      body: { ...body, version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.answering.sendBack(tx, keyed, version, body.comment),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }

  @Route(withdrawDecisionRoute)
  @RequirePermission('client_decision:close', decisionRouteResource('client_decision:close'))
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(withdrawDecisionRequestSchema)) body: WithdrawDecisionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: withdrawDecisionRoute.path,
      body: { ...body, version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.lifecycle.withdraw(tx, keyed, version, body.reason),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }

  @Route(supersedeDecisionRoute)
  @RequirePermission('client_decision:create', decisionRouteResource('client_decision:create'))
  async supersede(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Body(new ZodValidationPipe(supersedeDecisionRequestSchema)) body: SupersedeDecisionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const taken = {
      route: supersedeDecisionRoute.path,
      body,
      status: HttpStatus.CREATED,
      work: (tx: TenantTransaction) => this.lifecycle.supersede(tx, keyed, body),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }
}
