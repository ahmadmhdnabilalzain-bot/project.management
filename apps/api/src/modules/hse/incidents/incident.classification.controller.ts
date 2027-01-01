import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  classifyIncidentRoute,
  type ClassifyIncident,
  classifyIncidentSchema,
  type IncidentDetail,
  type IncidentNoticeList,
  listIncidentNoticesRoute,
  type NoticeNotRequired,
  noticeNotRequiredRoute,
  noticeNotRequiredSchema,
  type RecordNoticeSent,
  recordNoticeSentRoute,
  recordNoticeSentSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { Caller } from '../hse.commands.js';
import { hseForbidden } from '../hse.errors.js';
import { anywhereRoute } from '../hse.resource.js';
import { IncidentClassifyService } from './incident.classify.service.js';
import { IncidentNoticeService } from './incident.notice.service.js';
import { IncidentReads } from './incident.read.js';

const idPipe = new ZodValidationPipe(z.uuid());

/**
 * Classification and authority notices. Every write is a `PUT` with `If-Match`: sent twice, the
 * second finds the version gone, so no idempotency key is needed.
 */
@Controller()
export class IncidentClassificationController {
  constructor(
    @Inject(IncidentClassifyService) private readonly classifying: IncidentClassifyService,
    @Inject(IncidentNoticeService) private readonly notices: IncidentNoticeService,
    @Inject(IncidentReads) private readonly reads: IncidentReads,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(classifyIncidentRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  async classify(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(classifyIncidentSchema)) body: ClassifyIncident,
  ): Promise<IncidentDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.classifying.classify(tx, { caller, id: incidentId, expectedRowVersion }, body);
      return this.reads.written(tx, caller, incidentId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(listIncidentNoticesRoute)
  @RequirePermission('incident:view', anywhereRoute('incident:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
  ): Promise<IncidentNoticeList> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.notices.list(tx, caller, incidentId));
  }

  @Route(recordNoticeSentRoute)
  @RequirePermission('incident:notify_authority', anywhereRoute('incident:notify_authority'))
  sent(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('noticeId', idPipe) noticeId: string,
    @Body(new ZodValidationPipe(recordNoticeSentSchema)) body: RecordNoticeSent,
  ): Promise<IncidentNoticeList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const command = { caller, incidentId, noticeId, expectedRowVersion };
    return this.database.withScope(scope, (tx) => this.notices.recordSent(tx, command, body));
  }

  @Route(noticeNotRequiredRoute)
  @RequirePermission('incident:notify_authority', anywhereRoute('incident:notify_authority'))
  notRequired(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('noticeId', idPipe) noticeId: string,
    @Body(new ZodValidationPipe(noticeNotRequiredSchema)) body: NoticeNotRequired,
  ): Promise<IncidentNoticeList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const command = { caller, incidentId, noticeId, expectedRowVersion };
    return this.database.withScope(scope, (tx) => this.notices.markNotRequired(tx, command, body));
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
