import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createHolderRoute,
  type CreateHolder,
  createHolderSchema,
  createPositionRoute,
  type CreatePosition,
  createPositionSchema,
  getOrgChartRoute,
  type OrgChart,
  type OrgChartWriteResult,
  removeHolderRoute,
  removePositionRoute,
  updateHolderRoute,
  type UpdateHolder,
  updateHolderSchema,
  updatePositionRoute,
  type UpdatePosition,
  updatePositionSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { getRequestPrincipal, RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import {
  type ChartCommandRequest,
  type ChartCommandResult,
  OrgChartCommands,
} from './org-chart.commands.js';
import { chartForbidden } from './org-chart.errors.js';
import { orgChartResource } from './org-chart.resource.js';
import { type ChartViewer, OrgChartService } from './org-chart.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the chart: identify the caller, open the scope, call the service. */
@Controller()
export class OrgChartController {
  constructor(
    @Inject(OrgChartService) private readonly service: OrgChartService,
    @Inject(Database) private readonly database: Database,
    @Inject(OrgChartCommands) private readonly commands: OrgChartCommands,
  ) {}

  @Route(getOrgChartRoute)
  @RequirePermission('org_chart:view', orgChartResource)
  chart(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<OrgChart> {
    return this.scoped(request, projectId, (tx, viewer) => this.service.chart(tx, viewer));
  }

  @Route(createPositionRoute)
  @RequirePermission('position:create', orgChartResource)
  async createSeat(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createPositionSchema)) body: CreatePosition,
  ): Promise<OrgChartWriteResult> {
    return this.answer(
      reply,
      await this.commands.createSeat(this.caller(request, projectId), body),
    );
  }

  @Route(updatePositionRoute)
  @RequirePermission('position:edit', orgChartResource)
  async updateSeat(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('positionId', idPipe) positionId: string,
    @Body(new ZodValidationPipe(updatePositionSchema)) body: UpdatePosition,
  ): Promise<OrgChartWriteResult> {
    return this.change(request, reply, projectId, (tx, viewer, expected) =>
      this.service.updateSeat(tx, viewer, positionId, expected, body),
    );
  }

  @Route(removePositionRoute)
  @RequirePermission('position:remove', orgChartResource)
  async removeSeat(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('positionId', idPipe) positionId: string,
  ): Promise<OrgChartWriteResult> {
    return this.change(request, reply, projectId, (tx, viewer, expected) =>
      this.service.removeSeat(tx, viewer, positionId, expected),
    );
  }

  @Route(createHolderRoute)
  @RequirePermission('position:edit', orgChartResource)
  async addHolder(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('positionId', idPipe) positionId: string,
    @Body(new ZodValidationPipe(createHolderSchema)) body: CreateHolder,
  ): Promise<OrgChartWriteResult> {
    const caller = this.caller(request, projectId);
    return this.answer(reply, await this.commands.addHolder(caller, positionId, body));
  }

  @Route(updateHolderRoute)
  @RequirePermission('position:edit', orgChartResource)
  async updateHolder(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('positionId', idPipe) positionId: string,
    @Param('holderId', idPipe) holderId: string,
    @Body(new ZodValidationPipe(updateHolderSchema)) body: UpdateHolder,
  ): Promise<OrgChartWriteResult> {
    return this.change(request, reply, projectId, (tx, viewer, expected) =>
      this.service.updateHolder(tx, viewer, positionId, holderId, expected, body),
    );
  }

  @Route(removeHolderRoute)
  @RequirePermission('position:edit', orgChartResource)
  async removeHolder(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('positionId', idPipe) positionId: string,
    @Param('holderId', idPipe) holderId: string,
  ): Promise<OrgChartWriteResult> {
    return this.change(request, reply, projectId, (tx, viewer, expected) =>
      this.service.removeHolder(tx, viewer, positionId, holderId, expected),
    );
  }

  private async change(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    work: (
      tx: TenantTransaction,
      viewer: ChartViewer,
      expected: number,
    ) => Promise<OrgChartWriteResult>,
  ): Promise<OrgChartWriteResult> {
    const expected = parseIfMatch(request.headers['if-match']);
    const record = await this.scoped(request, projectId, (tx, viewer) =>
      work(tx, viewer, expected),
    );
    reply.header('etag', formatRowVersionEtag(record.rowVersion));
    return record;
  }

  private answer(reply: FastifyReply, result: ChartCommandResult): OrgChartWriteResult {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  private caller(request: FastifyRequest, projectId: string): ChartCommandRequest {
    const principal = getRequestPrincipal(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined) throw chartForbidden();
    const { tenantId, orgId: partyOrgId } = principal;
    return {
      viewer: { principal, projectId },
      scope: { tenantId, projectId, partyOrgId },
      headers: request.headers,
    };
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: ChartViewer) => Promise<T>,
  ): Promise<T> {
    const { scope, viewer } = this.caller(request, projectId);
    return this.database.withScope(scope, (tx) => work(tx, viewer));
  }
}
