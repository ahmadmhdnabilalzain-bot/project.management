import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AddDsrBlockerLinkRequest,
  addDsrBlockerLinkRequestSchema,
  addDsrBlockerLinkRoute,
  type Dsr,
  removeDsrBlockerLinkRoute,
  type UpdateDsrBlockerLinkRequest,
  updateDsrBlockerLinkRequestSchema,
  updateDsrBlockerLinkRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { dailyReportResource } from '../site.resource.js';
import { ReportBlockerLinkService } from './report-blocker-link.service.js';
import { answer, id, sectionOf } from './report.http.js';

/** HTTP transport of the blocker links of a daily report. */
@Controller()
export class ReportBlockerLinkController {
  constructor(@Inject(ReportBlockerLinkService) private readonly links: ReportBlockerLinkService) {}

  @Route(addDsrBlockerLinkRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrBlockerLinkRequestSchema)) body: AddDsrBlockerLinkRequest,
  ): Promise<Dsr> {
    const made = await this.links.add(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrBlockerLinkRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('linkId', id) linkId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrBlockerLinkRequestSchema))
    body: UpdateDsrBlockerLinkRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.links.update(target, linkId, version, body));
  }

  @Route(removeDsrBlockerLinkRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('linkId', id) linkId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.links.remove(target, linkId, version));
  }
}
