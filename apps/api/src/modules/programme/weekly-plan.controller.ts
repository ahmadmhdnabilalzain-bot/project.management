/** HTTP transport of the weekly plan. */
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  commitActivityRoute,
  commitActivitySchema,
  type CommitActivity,
  type CommitmentResult,
  commitmentResultSchema,
  getWeeklyPlanRoute,
  recordCommitmentResultRoute,
  removeCommitmentRoute,
  type WeeklyPlan,
  type WeeklyPlanQuery,
  weeklyPlanQuerySchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planResource } from '../progress/plan.resource.js';
import { callerOf } from './programme.caller.js';
import { runProgrammeCommand } from './programme.commands.js';
import { WeeklyPlanService } from './weekly-plan.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class WeeklyPlanController {
  constructor(
    @Inject(WeeklyPlanService) private readonly service: WeeklyPlanService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(getWeeklyPlanRoute)
  @RequirePermission('look_ahead:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(weeklyPlanQuerySchema)) query: WeeklyPlanQuery,
  ): Promise<WeeklyPlan> {
    const caller = callerOf(request);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, (tx) =>
      this.service.get(tx, caller, projectId, query.week),
    );
  }

  @Route(commitActivityRoute)
  @RequirePermission('look_ahead:edit', planResource)
  async commit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(commitActivitySchema)) body: CommitActivity,
  ): Promise<unknown> {
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: commitActivityRoute,
      status: 201,
      params: { projectId },
      body,
      work: async (tx, caller) => ({
        body: await this.service.commit(tx, caller, projectId, body),
      }),
    });
  }

  @Route(recordCommitmentResultRoute)
  @RequirePermission('look_ahead:edit', planResource)
  async answer(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('commitmentId', idPipe) commitmentId: string,
    @Body(new ZodValidationPipe(commitmentResultSchema)) body: CommitmentResult,
  ): Promise<unknown> {
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: recordCommitmentResultRoute,
      status: 200,
      params: { projectId, commitmentId },
      body,
      work: async (tx, caller) => ({
        body: await this.service.answer(tx, caller, projectId, commitmentId, body),
      }),
    });
  }

  @Route(removeCommitmentRoute)
  @RequirePermission('look_ahead:edit', planResource)
  async remove(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('commitmentId', idPipe) commitmentId: string,
  ): Promise<{ id: string }> {
    const caller = callerOf(request);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, (tx) =>
      this.service.remove(tx, caller, projectId, commitmentId),
    );
  }
}
