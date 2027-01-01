import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  closeIncidentRoute,
  emptyCommandSchema,
  getInvestigationRoute,
  type IncidentDetail,
  type Investigation,
  type ReviewInvestigation,
  reviewInvestigationRoute,
  reviewInvestigationSchema,
  type SetCauses,
  setCausesRoute,
  setCausesSchema,
  startInvestigationRoute,
  submitInvestigationRoute,
  type WorkResumed,
  workResumedRoute,
  workResumedSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { anywhereRoute } from '../hse.resource.js';
import { callerOf } from './incident.caller.js';
import { IncidentCloseService } from './incident.close.service.js';
import {
  type FollowupCommand,
  IncidentInvestigationService,
} from './incident.investigation.service.js';
import { IncidentReads } from './incident.read.js';

const idPipe = new ZodValidationPipe(z.uuid());
const empty = new ZodValidationPipe(emptyCommandSchema);

/**
 * The investigation, work resumed and closing. Every write is a `PUT` with `If-Match`: sent
 * twice, the second finds the version gone.
 */
@Controller()
export class IncidentInvestigationController {
  constructor(
    @Inject(IncidentInvestigationService)
    private readonly investigations: IncidentInvestigationService,
    @Inject(IncidentCloseService) private readonly closing: IncidentCloseService,
    @Inject(IncidentReads) private readonly reads: IncidentReads,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getInvestigationRoute)
  @RequirePermission('incident:view', anywhereRoute('incident:view'))
  read(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
  ): Promise<Investigation> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.investigations.read(tx, caller, incidentId));
  }

  @Route(startInvestigationRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  start(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(empty) _body: unknown,
  ): Promise<Investigation> {
    return this.step(request, projectId, incidentId, (tx, command) =>
      this.investigations.start(tx, command),
    );
  }

  @Route(setCausesRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  causes(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(setCausesSchema)) body: SetCauses,
  ): Promise<Investigation> {
    return this.step(request, projectId, incidentId, (tx, command) =>
      this.investigations.setCauses(tx, command, body),
    );
  }

  @Route(submitInvestigationRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  submit(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(empty) _body: unknown,
  ): Promise<Investigation> {
    return this.step(request, projectId, incidentId, (tx, command) =>
      this.investigations.submit(tx, command),
    );
  }

  @Route(reviewInvestigationRoute)
  @RequirePermission('incident:close', anywhereRoute('incident:close'))
  review(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(reviewInvestigationSchema)) body: ReviewInvestigation,
  ): Promise<Investigation> {
    return this.step(request, projectId, incidentId, (tx, command) =>
      this.investigations.review(tx, command, body),
    );
  }

  @Route(workResumedRoute)
  @RequirePermission('incident:resume_work', anywhereRoute('incident:resume_work'))
  workResumed(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(workResumedSchema)) body: WorkResumed,
  ): Promise<IncidentDetail> {
    return this.changed(request, reply, projectId, incidentId, (tx, command) =>
      this.closing.resumeWork(tx, command, body),
    );
  }

  @Route(closeIncidentRoute)
  @RequirePermission('incident:close', anywhereRoute('incident:close'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(empty) _body: unknown,
  ): Promise<IncidentDetail> {
    return this.changed(request, reply, projectId, incidentId, (tx, command) =>
      this.closing.close(tx, command),
    );
  }

  private step<Result>(
    request: FastifyRequest,
    projectId: string,
    incidentId: string,
    work: (tx: TenantTransaction, command: FollowupCommand) => Promise<Result>,
  ): Promise<Result> {
    const { caller, scope } = callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    return this.database.withScope(scope, (tx) =>
      work(tx, { caller, incidentId, expectedRowVersion }),
    );
  }

  /** A change of the incident itself: answered with the incident and its new version. */
  private async changed(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    incidentId: string,
    work: (tx: TenantTransaction, command: FollowupCommand) => Promise<void>,
  ): Promise<IncidentDetail> {
    const detail = await this.step(request, projectId, incidentId, async (tx, command) => {
      await work(tx, command);
      return this.reads.written(tx, command.caller, incidentId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }
}
