import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type FreezeProgress,
  freezeProgressReportRoute,
  freezeProgressSchema,
  getProgressReportRoute,
  listProgressReportsRoute,
  type ProgressReportDetail,
  type ProgressReportList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { commandRequest, principalOf, send } from '../plan-http.js';
import { replayPlanCommand, runPlanCommand } from '../plan.commands.js';
import { progressReportResource } from './report.resource.js';
import { ProgressReportService } from './report.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the progress reports: identify, parse, call, shape. */
@Controller()
export class ProgressReportController {
  constructor(
    @Inject(ProgressReportService) private readonly service: ProgressReportService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(freezeProgressReportRoute)
  @RequirePermission('progress_report:submit', progressReportResource)
  async freeze(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(freezeProgressSchema)) body: FreezeProgress,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const shape = { route: freezeProgressReportRoute, params: {}, body, status: 201 } as const;
    // The key first: the gathering is long, and may refuse what was accepted before.
    const replayed = await replayPlanCommand(this.idempotency, command, shape);
    if (replayed !== null) return send(reply, replayed);
    const snapshot = await this.service.gather(command.caller.tenantId, projectId, body);
    const result = await runPlanCommand(this.idempotency, command, shape, (tx) =>
      this.service.freeze(tx, command.caller, projectId, body, snapshot),
    );
    return send(reply, result);
  }

  @Route(listProgressReportsRoute)
  @RequirePermission('progress_report:view', progressReportResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ProgressReportList> {
    return this.service.list(principalOf(request).tenantId, projectId);
  }

  @Route(getProgressReportRoute)
  @RequirePermission('progress_report:view', progressReportResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('reportId', idPipe) reportId: string,
  ): Promise<ProgressReportDetail> {
    return this.service.get(principalOf(request).tenantId, projectId, reportId);
  }
}
