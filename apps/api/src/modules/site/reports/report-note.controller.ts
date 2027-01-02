import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AddDsrNoteRequest,
  addDsrNoteRequestSchema,
  addDsrNoteRoute,
  type Dsr,
  removeDsrNoteRoute,
  type UpdateDsrNoteRequest,
  updateDsrNoteRequestSchema,
  updateDsrNoteRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { dailyReportResource } from '../site.resource.js';
import { ReportNoteService } from './report-note.service.js';
import { answer, id, sectionOf } from './report.http.js';

/** HTTP transport of the notes of a daily report. */
@Controller()
export class ReportNoteController {
  constructor(@Inject(ReportNoteService) private readonly notes: ReportNoteService) {}

  @Route(addDsrNoteRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Body(new ZodValidationPipe(addDsrNoteRequestSchema)) body: AddDsrNoteRequest,
  ): Promise<Dsr> {
    const made = await this.notes.add(sectionOf(request, projectId, sectionId), body);
    return answer(request, reply, made.family, made.created);
  }

  @Route(updateDsrNoteRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('noteId', id) noteId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(updateDsrNoteRequestSchema)) body: UpdateDsrNoteRequest,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.notes.update(target, noteId, version, body));
  }

  @Route(removeDsrNoteRoute)
  @RequirePermission('dsr:edit', dailyReportResource)
  async remove(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', id) projectId: string,
    @Param('sectionId', id) sectionId: string,
    @Param('noteId', id) noteId: string,
    @Headers('if-match') ifMatch: string | undefined,
  ): Promise<Dsr> {
    const target = sectionOf(request, projectId, sectionId);
    const version = parseIfMatch(ifMatch);
    return answer(request, reply, await this.notes.remove(target, noteId, version));
  }
}
