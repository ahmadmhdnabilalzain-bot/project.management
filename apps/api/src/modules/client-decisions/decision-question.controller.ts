/** The routes of the question back: the company asked asks, the company that asked replies. */
import { Body, Controller, Headers, HttpStatus, Inject, Param, Req, Res } from '@nestjs/common';
import {
  askDecisionQuestionRequestSchema,
  askDecisionQuestionRoute,
  type AskDecisionQuestionRequest,
  type DecisionDetail,
  replyDecisionQuestionRequestSchema,
  replyDecisionQuestionRoute,
  type ReplyDecisionQuestionRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../platform/idempotency/index.js';
import { DecisionQuestions } from './decision-question.service.js';
import { decisionRouteResource } from './decision.access.js';
import { DecisionCommands } from './decision.commands.js';
import { idPipe, keyedTarget, sendAnswer } from './decision.http.js';

@Controller()
export class DecisionQuestionController {
  constructor(
    @Inject(DecisionCommands) private readonly commands: DecisionCommands,
    @Inject(DecisionQuestions) private readonly questions: DecisionQuestions,
  ) {}

  @Route(askDecisionQuestionRoute)
  @RequirePermission('client_decision:approve', decisionRouteResource('client_decision:approve'))
  async ask(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(askDecisionQuestionRequestSchema)) body: AskDecisionQuestionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: askDecisionQuestionRoute.path,
      body: { ...body, version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.questions.ask(tx, keyed, version, body),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }

  @Route(replyDecisionQuestionRoute)
  @RequirePermission('client_decision:edit', decisionRouteResource('client_decision:edit'))
  async replyTo(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('decisionId', idPipe) id: string,
    @Headers(IDEMPOTENCY_KEY_HEADER) keyHeader: string | undefined,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(replyDecisionQuestionRequestSchema))
    body: ReplyDecisionQuestionRequest,
  ): Promise<DecisionDetail> {
    const keyed = keyedTarget(request, projectId, id, keyHeader);
    const version = parseIfMatch(ifMatch);
    const taken = {
      route: replyDecisionQuestionRoute.path,
      body: { ...body, version },
      status: HttpStatus.OK,
      work: (tx: TenantTransaction) => this.questions.reply(tx, keyed, version, body),
    };
    return sendAnswer(reply, await this.commands.step(keyed, taken));
  }
}
