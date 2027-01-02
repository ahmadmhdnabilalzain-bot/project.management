import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  type AddManHours,
  addManHoursRoute,
  addManHoursSchema,
  confirmManHoursRoute,
  type CorrectManHours,
  correctManHoursRoute,
  correctManHoursSchema,
  listManHoursRoute,
  type ManHours,
  type ManHoursList,
  type PeriodQuery,
  periodQuerySchema,
  type SafetyStatistics,
  safetyStatisticsRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyService } from '../../../platform/idempotency/index.js';
import { IdempotentCommands } from '../hse.commands.js';
import { anywhereRoute } from '../hse.resource.js';
import { callerOf } from '../incidents/incident.caller.js';
import { type ManHoursCommand, ManHoursService } from './man-hours.service.js';
import { StatisticsService } from './statistics.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const periodPipe = new ZodValidationPipe(periodQuerySchema);

/** The hours each company worked, and the safety figures computed from them. */
@Controller()
export class StatisticsController {
  constructor(
    @Inject(ManHoursService) private readonly hours: ManHoursService,
    @Inject(StatisticsService) private readonly statistics: StatisticsService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listManHoursRoute)
  @RequirePermission('man_hours:view', anywhereRoute('man_hours:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(periodPipe) query: PeriodQuery,
  ): Promise<ManHoursList> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.hours.list(tx, caller, query));
  }

  @Route(addManHoursRoute)
  @RequirePermission('man_hours:create', anywhereRoute('man_hours:create'))
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(addManHoursSchema)) body: AddManHours,
  ): Promise<ManHours> {
    const { caller, scope } = callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const commands = new IdempotentCommands<ManHours>(
      (tx, reader, id) => this.hours.one(tx, reader, id),
      this.idempotency,
    );
    const answered = await commands.run({
      caller,
      scope,
      keyHeader: Array.isArray(header) ? header[0] : header,
      route: { template: addManHoursRoute.path, params: {} },
      body,
      status: 201,
      authorise: (tx) => this.hours.assertMayAdd(tx, caller),
      work: (tx) => this.hours.add(tx, caller, body),
    });
    reply.status(answered.status);
    void reply.headers(answered.headers);
    return answered.body;
  }

  @Route(correctManHoursRoute)
  @RequirePermission('man_hours:create', anywhereRoute('man_hours:create'))
  correct(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('entryId', idPipe) entryId: string,
    @Body(new ZodValidationPipe(correctManHoursSchema)) body: CorrectManHours,
  ): Promise<ManHours> {
    return this.step(request, reply, { projectId, entryId }, (tx, command) =>
      this.hours.correct(tx, command, body),
    );
  }

  @Route(confirmManHoursRoute)
  @RequirePermission('man_hours:approve', anywhereRoute('man_hours:approve'))
  confirm(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('entryId', idPipe) entryId: string,
  ): Promise<ManHours> {
    return this.step(request, reply, { projectId, entryId }, (tx, command) =>
      this.hours.confirm(tx, command),
    );
  }

  @Route(safetyStatisticsRoute)
  @RequirePermission('hsekpi:view', anywhereRoute('hsekpi:view'))
  figures(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(periodPipe) query: PeriodQuery,
  ): Promise<SafetyStatistics> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.statistics.read(tx, caller, query));
  }

  private async step(
    request: FastifyRequest,
    reply: FastifyReply,
    ids: { projectId: string; entryId: string },
    work: (tx: TenantTransaction, command: ManHoursCommand) => Promise<ManHours>,
  ): Promise<ManHours> {
    const { caller, scope } = callerOf(request, ids.projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const entry = await this.database.withScope(scope, (tx) =>
      work(tx, { caller, entryId: ids.entryId, expectedRowVersion }),
    );
    void reply.header('etag', formatRowVersionEtag(entry.rowVersion));
    return entry;
  }
}
