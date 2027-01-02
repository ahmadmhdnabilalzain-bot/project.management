import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  getIncidentRoute,
  type IncidentChoices,
  incidentChoicesRoute,
  type IncidentDetail,
  type IncidentList,
  type ListIncidentsQuery,
  listIncidentsQuerySchema,
  listIncidentsRoute,
  type ReportIncident,
  reportIncidentRoute,
  reportIncidentSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { type Caller, type IdempotentCommands } from '../hse.commands.js';
import { hseForbidden } from '../hse.errors.js';
import { anywhereRoute } from '../hse.resource.js';
import { incidentChoices } from './incident.choices.js';
import { IncidentReads } from './incident.read.js';
import { IncidentRepository } from './incident.repository.js';
import { IncidentReportService } from './incident.report.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('incidents', 'reportedAt desc,id desc');

export type IncidentCommands = IdempotentCommands<IncidentDetail>;
export const INCIDENT_COMMANDS = Symbol('INCIDENT_COMMANDS');

/** Identify the caller, open the scope, call the service. */
@Controller()
export class IncidentController {
  constructor(
    @Inject(IncidentReportService) private readonly reporting: IncidentReportService,
    @Inject(IncidentReads) private readonly reads: IncidentReads,
    @Inject(IncidentRepository) private readonly incidents: IncidentRepository,
    @Inject(INCIDENT_COMMANDS) private readonly commands: IncidentCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listIncidentsRoute)
  @RequirePermission('incident:view', anywhereRoute('incident:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listIncidentsQuerySchema)) query: ListIncidentsQuery,
  ): Promise<IncidentList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(incidentChoicesRoute)
  @RequirePermission('incident:create', anywhereRoute('incident:create'))
  async choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<IncidentChoices> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => incidentChoices(tx, caller, this.incidents));
  }

  @Route(getIncidentRoute)
  @RequirePermission('incident:view', anywhereRoute('incident:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
  ): Promise<IncidentDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, incidentId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(reportIncidentRoute)
  @RequirePermission('incident:create', anywhereRoute('incident:create'))
  async report(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(reportIncidentSchema)) body: ReportIncident,
  ): Promise<IncidentDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const answered = await this.commands.run({
      caller,
      scope,
      keyHeader: Array.isArray(header) ? header[0] : header,
      route: { template: reportIncidentRoute.path, params: {} },
      body,
      status: 201,
      authorise: () => {
        this.reporting.assertMayReport(caller);
        return Promise.resolve();
      },
      work: (tx) => this.reporting.report(tx, caller, body),
    });
    reply.status(answered.status);
    void reply.headers(answered.headers);
    return answered.body;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw hseForbidden();
    const caller: Caller = { principal, projectId };
    return { caller, scope };
  }
}
