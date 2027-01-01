import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AddDsrHindranceRequest,
  addDsrHindranceRequestSchema,
  addDsrHindranceRoute,
  type Dsr,
  removeDsrHindranceRoute,
  type UpdateDsrHindranceRequest,
  updateDsrHindranceRequestSchema,
  updateDsrHindranceRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { dailyReportResource } from '../site.resource.js';
import { ReportHindranceService } from './report-hindrance.service.js';
import { answer, id, sectionOf } from './report.http.js';

/** HTTP transport of the hindrances of a daily report. */
@Controller()
export class ReportHindranceController {
  constructor(
    @Inject(ReportHindranceService) private readonly hindrances: ReportHindranceService,
  ) {}

  @Route(addDsrHindranceRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrHindranceRequestSchema)) body: AddDsrHindranceRequest,
  ): Promise<Dsr> {
    const made = await this.hindrances.add(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrHindranceRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('hindranceId', id) hindranceId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrHindranceRequestSchema)) body: UpdateDsrHindranceRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.hindrances.update(target, hindranceId, version, body));
  }

  @Route(removeDsrHindranceRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('hindranceId', id) hindranceId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.hindrances.remove(target, hindranceId, version));
  }
}
