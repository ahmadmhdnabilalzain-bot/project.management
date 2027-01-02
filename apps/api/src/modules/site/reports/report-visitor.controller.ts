import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AddDsrVisitorRequest,
  addDsrVisitorRequestSchema,
  addDsrVisitorRoute,
  type Dsr,
  removeDsrVisitorRoute,
  type UpdateDsrVisitorRequest,
  updateDsrVisitorRequestSchema,
  updateDsrVisitorRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { dailyReportResource } from '../site.resource.js';
import { ReportVisitorService } from './report-visitor.service.js';
import { answer, id, sectionOf } from './report.http.js';

/** HTTP transport of the visits of a daily report. */
@Controller()
export class ReportVisitorController {
  constructor(@Inject(ReportVisitorService) private readonly visitors: ReportVisitorService) {}

  @Route(addDsrVisitorRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrVisitorRequestSchema)) body: AddDsrVisitorRequest,
  ): Promise<Dsr> {
    const made = await this.visitors.add(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrVisitorRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('visitorId', id) visitorId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrVisitorRequestSchema)) body: UpdateDsrVisitorRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.visitors.update(target, visitorId, version, body));
  }

  @Route(removeDsrVisitorRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('visitorId', id) visitorId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.visitors.remove(target, visitorId, version));
  }
}
