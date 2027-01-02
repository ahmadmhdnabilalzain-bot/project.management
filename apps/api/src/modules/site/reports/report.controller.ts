import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  addDsrEvidenceRequestSchema,
  addDsrEvidenceRoute,
  addDsrWorkLineRequestSchema,
  addDsrEquipmentLineRequestSchema,
  addDsrEquipmentLineRoute,
  addDsrWorkLineRoute,
  dsrComplianceQuerySchema,
  dsrComplianceRoute,
  amendDsrRequestSchema,
  amendDsrRoute,
  ensureDsrRequestSchema,
  ensureDsrRoute,
  getDsrRoute,
  listDsrQuerySchema,
  listDsrRoute,
  openDsrSectionRequestSchema,
  openDsrSectionRoute,
  type MarkDsrNotReportingRequest,
  markDsrNotReportingRequestSchema,
  markDsrNotReportingRoute,
  putDsrWeatherRequestSchema,
  putDsrWeatherRoute,
  removeDsrWorkLineRoute,
  returnDsrSectionRoute,
  submitDsrRoute,
  submitDsrSectionRoute,
  updateDsrRequestSchema,
  updateDsrRoute,
  updateDsrSectionRequestSchema,
  updateDsrSectionRoute,
  updateDsrWorkLineRequestSchema,
  updateDsrWorkLineRoute,
  updateDsrEquipmentLineRequestSchema,
  updateDsrEquipmentLineRoute,
  removeDsrEquipmentLineRoute,
  type AddDsrEvidenceRequest,
  type DsrComplianceQuery,
  type DsrComplianceResponse,
  type AddDsrWorkLineRequest,
  type AddDsrEquipmentLineRequest,
  type AmendDsrRequest,
  type Dsr,
  type DsrSummary,
  type EnsureDsrRequest,
  type ListDsrQuery,
  type OpenDsrSectionRequest,
  type PutDsrWeatherRequest,
  type UpdateDsrRequest,
  type UpdateDsrSectionRequest,
  type UpdateDsrWorkLineRequest,
  type UpdateDsrEquipmentLineRequest,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { nextLink } from '../../../platform/http/next-link.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { dailyReportResource } from '../site.resource.js';
import { principalOf } from '../site-request.js';
import { ReportAmendmentService } from './report-amendment.service.js';
import { ReportComplianceService } from './report-compliance.service.js';
import { ReportSectionService } from './report-section.service.js';
import { answer, id, sectionOf } from './report.http.js';
import { ReportSubmitService } from './report-submit.service.js';
import { ReportService } from './report.service.js';
import { toSummaries } from './report.view.js';

const day = new ZodValidationPipe(z.iso.date());

/** HTTP transport of the daily report: identify the caller, parse, call, shape. */
@Controller()
export class ReportController {
  constructor(
    @Inject(ReportService) private readonly reports: ReportService,
    @Inject(ReportSectionService) private readonly sections: ReportSectionService,
    @Inject(ReportSubmitService) private readonly sending: ReportSubmitService,
    @Inject(ReportAmendmentService) private readonly amendments: ReportAmendmentService,
    @Inject(ReportComplianceService) private readonly compliance: ReportComplianceService,
  ) {}

  @Route(submitDsrRoute)
  @RequirePermission('dsr:submit', dailyReportResource)
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = { principal: principalOf(request), projectId, reportId };
    return answer(request, reply, await this.sending.submit(target, parseIfMatch(ifMatch)));
  }

  @Route(listDsrRoute)
  @RequirePermission('dsr:view', dailyReportResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Query(new ZodValidationPipe(listDsrQuerySchema)) query: ListDsrQuery,
  ): Promise<{ items: DsrSummary[]; nextCursor: string | null }> {
    const { rows, nextCursor } = await this.reports.list(principalOf(request), projectId, query);
    if (nextCursor !== null) {
      const path = `/v1/projects/${projectId}/daily-reports`;
      const { from, to, limit } = query;
      reply.header('link', nextLink(path, { from, to, limit, cursor: nextCursor }));
    }
    return { items: toSummaries(rows), nextCursor };
  }

  @Route(dsrComplianceRoute)
  @RequirePermission('dsr:view', dailyReportResource)
  calendar(
    @Req() request: FastifyRequest,
    @Param('projectId', id) projectId: string,
    @Query(new ZodValidationPipe(dsrComplianceQuerySchema)) period: DsrComplianceQuery,
  ): Promise<DsrComplianceResponse> {
    return this.compliance.of(principalOf(request), projectId, period);
  }

  @Route(getDsrRoute)
  @RequirePermission('dsr:view', dailyReportResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
  ): Promise<Dsr> {
    const target = { principal: principalOf(request), projectId, reportId };
    const { family, openStep } = await this.reports.get(target);
    return { ...answer(request, reply, family), openStep };
  }

  @Route(ensureDsrRoute)
  @RequirePermission('dsr:create', dailyReportResource)
  async ensure(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportDate', day) reportDate: string,
    @Body(new ZodValidationPipe(ensureDsrRequestSchema)) body: EnsureDsrRequest,
  ): Promise<Dsr> {
    const principal = principalOf(request);
    const made = await this.reports.ensure({ principal, projectId, reportDate, body });
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrRequestSchema)) body: UpdateDsrRequest,
  ): Promise<Dsr> {
    const target = { principal: principalOf(request), projectId, reportId };
    return answer(request, reply, await this.reports.update(target, parseIfMatch(ifMatch), body));
  }

  @Route(putDsrWeatherRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async putWeather(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Body(new ZodValidationPipe(putDsrWeatherRequestSchema)) body: PutDsrWeatherRequest,
  ): Promise<Dsr> {
    const target = { principal: principalOf(request), projectId, reportId };
    return answer(request, reply, await this.reports.putWeather(target, body.typed));
  }

  @Route(openDsrSectionRoute)
  @RequirePermission('dsr:create', dailyReportResource)
  async openSection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Body(new ZodValidationPipe(openDsrSectionRequestSchema)) body: OpenDsrSectionRequest,
  ): Promise<Dsr> {
    const principal = principalOf(request);
    const made = await this.sections.open(principal, projectId, reportId, body.organisationId);
    return answer(request, reply, made.family, made.created);
  }

  @Route(markDsrNotReportingRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async markNotReporting(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Body(new ZodValidationPipe(markDsrNotReportingRequestSchema)) body: MarkDsrNotReportingRequest,
  ): Promise<Dsr> {
    const principal = principalOf(request);
    const family = await this.sections.markNotReporting(principal, projectId, reportId, body);
    return answer(request, reply, family, false);
  }

  @Route(updateDsrSectionRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async updateSection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrSectionRequestSchema)) body: UpdateDsrSectionRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    return answer(request, reply, await this.sections.update(target, parseIfMatch(ifMatch), body));
  }

  @Route(submitDsrSectionRoute)
  @RequirePermission('dsr:submit', dailyReportResource)
  async submitSection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    return answer(request, reply, await this.sections.submit(target, parseIfMatch(ifMatch)));
  }

  @Route(amendDsrRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async amend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('reportId', id) reportId: string,
    @Body(new ZodValidationPipe(amendDsrRequestSchema)) body: AmendDsrRequest,
  ): Promise<Dsr> {
    const target = { principal: principalOf(request), projectId, reportId };
    return answer(request, reply, await this.amendments.amend(target, body), true);
  }

  @Route(returnDsrSectionRoute)
  @RequirePermission('dsr:review', dailyReportResource)
  async returnSection(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    return answer(request, reply, await this.sections.sendBack(target, parseIfMatch(ifMatch)));
  }

  @Route(addDsrWorkLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async addLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrWorkLineRequestSchema)) body: AddDsrWorkLineRequest,
  ): Promise<Dsr> {
    const made = await this.sections.addLine(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrWorkLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async updateLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('lineId', id) lineId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrWorkLineRequestSchema)) body: UpdateDsrWorkLineRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.sections.updateLine(target, lineId, version, body));
  }

  @Route(removeDsrWorkLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async removeLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('lineId', id) lineId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    return answer(
      request,
      reply,
      await this.sections.removeLine(target, lineId, parseIfMatch(ifMatch)),
    );
  }

  @Route(addDsrEquipmentLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async addEquipmentLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrEquipmentLineRequestSchema)) body: AddDsrEquipmentLineRequest,
  ): Promise<Dsr> {
    const made = await this.sections.addEquipmentLine(
      sectionOf(request, projectId, sectionId),
      body,
    );
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrEquipmentLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async updateEquipmentLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('lineId', id) lineId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrEquipmentLineRequestSchema))
    body: UpdateDsrEquipmentLineRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(
      request,
      reply,
      await this.sections.updateEquipmentLine(target, lineId, version, body),
    );
  }

  @Route(removeDsrEquipmentLineRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async removeEquipmentLine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('lineId', id) lineId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    return answer(
      request,
      reply,
      await this.sections.removeEquipmentLine(target, lineId, parseIfMatch(ifMatch)),
    );
  }

  @Route(addDsrEvidenceRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async addEvidence(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrEvidenceRequestSchema)) body: AddDsrEvidenceRequest,
  ): Promise<Dsr> {
    const made = await this.sections.addEvidence(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }
}
