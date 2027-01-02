import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type BackChargeDetail,
  getBackChargeRoute,
  changeBackChargeRoute,
  raiseBackChargeSchema,
  type RaiseBackCharge,
  notifyBackChargeRoute,
  notifyBackChargeSchema,
  type NotifyBackCharge,
  answerBackChargeRoute,
  answerBackChargeSchema,
  type AnswerBackCharge,
  withdrawBackChargeRoute,
  withdrawBackChargeSchema,
  type WithdrawBackCharge,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { BackChargeService } from './back-charge.service.js';
import { answer } from './subcontracts.http.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class BackChargeController {
  constructor(
    @Inject(BackChargeService) private readonly charges: BackChargeService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getBackChargeRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('backChargeId', idPipe) id: string,
  ): Promise<BackChargeDetail> {
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.charges.get(tx, caller, id));
  }

  @Route(changeBackChargeRoute)
  @AuthorisedInService()
  change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('backChargeId', idPipe) id: string,
    @Body(new ZodValidationPipe(raiseBackChargeSchema)) body: RaiseBackCharge,
  ): Promise<BackChargeDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.charges.change(tx, caller, id, body, version));
  }

  @Route(notifyBackChargeRoute)
  @HttpCode(200)
  @AuthorisedInService()
  notify(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('backChargeId', idPipe) id: string,
    @Body(new ZodValidationPipe(notifyBackChargeSchema)) body: NotifyBackCharge,
  ): Promise<BackChargeDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.charges.notify(tx, caller, id, body, version));
  }

  @Route(answerBackChargeRoute)
  @HttpCode(200)
  @AuthorisedInService()
  answer(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('backChargeId', idPipe) id: string,
    @Body(new ZodValidationPipe(answerBackChargeSchema)) body: AnswerBackCharge,
  ): Promise<BackChargeDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.charges.answer(tx, caller, id, body, version));
  }

  @Route(withdrawBackChargeRoute)
  @HttpCode(200)
  @AuthorisedInService()
  withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('backChargeId', idPipe) id: string,
    @Body(new ZodValidationPipe(withdrawBackChargeSchema)) body: WithdrawBackCharge,
  ): Promise<BackChargeDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.charges.withdraw(tx, caller, id, body, version));
  }
}
