import {
  type CalculatePayRun,
  calculatePayRunSchema,
  type PayRun,
  type PayRunPage,
  type PayRunQuery,
  payMonthParamSchema,
  payRunQuerySchema,
  payRunRoutes,
  type ReturnPayRun,
  returnPayRunSchema,
} from '@pm/contracts';
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { PayCalculationService } from './pay-calculation.service.js';
import { companyPayResource, payActorOf } from './pay-run.actor.js';
import { PayRunService } from './pay-run.service.js';
import { type PayRunStep, STEP_PERMISSIONS } from './pay-run.steps.js';

const monthPipe = new ZodValidationPipe(payMonthParamSchema);

/** HTTP transport for a company's pay run. Every route is a company route. */
@Controller()
export class PayRunController {
  constructor(
    @Inject(PayRunService) private readonly runs: PayRunService,
    @Inject(PayCalculationService) private readonly calculations: PayCalculationService,
  ) {}

  @Route(payRunRoutes.get)
  @CompanyRoute()
  @RequirePermission('payroll:view', companyPayResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('organisationId') organisationId: string,
    @Param('month', monthPipe) month: string,
    @Query(new ZodValidationPipe(payRunQuerySchema)) query: PayRunQuery,
  ): Promise<PayRunPage> {
    const run = await this.runs.read(payActorOf(request), month, query);
    const { limit, nextCursor } = run.page;
    if (nextCursor !== null) {
      const path = payRunRoutes.get.path
        .replace('{organisationId}', organisationId)
        .replace('{month}', month);
      reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
    }
    reply.header('etag', formatRowVersionEtag(run.rowVersion));
    return run;
  }

  @Route(payRunRoutes.calculate)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('payroll:prepare', companyPayResource)
  async calculate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('month', monthPipe) month: string,
    @Body(new ZodValidationPipe(calculatePayRunSchema)) body: CalculatePayRun,
  ): Promise<PayRun> {
    const run = await this.calculations.calculate(payActorOf(request), month, body);
    reply.header('etag', formatRowVersionEtag(run.rowVersion));
    return run;
  }

  @Route(payRunRoutes.submit)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission(STEP_PERMISSIONS.submit, companyPayResource)
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('month', monthPipe) month: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<PayRun> {
    return this.step(request, reply, month, 'submit', ifMatch);
  }

  @Route(payRunRoutes.approve)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission(STEP_PERMISSIONS.approve, companyPayResource)
  approve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('month', monthPipe) month: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<PayRun> {
    return this.step(request, reply, month, 'approve', ifMatch);
  }

  @Route(payRunRoutes.return)
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission(STEP_PERMISSIONS.return, companyPayResource)
  sendBack(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('month', monthPipe) month: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(returnPayRunSchema)) body: ReturnPayRun,
  ): Promise<PayRun> {
    return this.step(request, reply, month, 'return', ifMatch, body.reason);
  }

  private async step(
    request: FastifyRequest,
    reply: FastifyReply,
    month: string,
    step: PayRunStep,
    ifMatch: string | undefined,
    reason?: string,
  ): Promise<PayRun> {
    const run = await this.runs.take(
      payActorOf(request),
      month,
      step,
      parseIfMatch(ifMatch),
      reason,
    );
    reply.header('etag', formatRowVersionEtag(run.rowVersion));
    return run;
  }
}
