import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CreateExport,
  createExportRoute,
  createExportSchema,
  downloadExportRoute,
  type ExportDownload,
  type ExportJob,
  getExportRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import type { ExportSeat } from './export-dataset.js';
import { exportNotFound } from './export.errors.js';
import { ExportService } from './export.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
/** A link to a file, and the state of a personal job, are kept by nobody on the way. */
const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
function seatOf(request: FastifyRequest, projectId: string): ExportSeat {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw exportNotFound();
  if (scope.projectId !== projectId) throw exportNotFound();
  return { principal, scope: { ...scope, participantId: scope.participantId }, projectId };
}

/** What may be exported depends on the list, so the service asks the list. */
@Controller()
export class ExportController {
  constructor(@Inject(ExportService) private readonly exports: ExportService) {}

  @Route(createExportRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createExportSchema)) body: CreateExport,
  ): Promise<unknown> {
    const key = request.headers['idempotency-key'];
    const { response, replayed } = await this.exports.create(
      seatOf(request, projectId),
      typeof key === 'string' ? key : undefined,
      body,
    );
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }

  @Route(getExportRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('exportId', idPipe) exportId: string,
  ): Promise<ExportJob> {
    reply.header('cache-control', NO_STORE);
    return this.exports.get(seatOf(request, projectId), exportId);
  }

  @Route(downloadExportRoute)
  @AuthorisedInService()
  download(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('exportId', idPipe) exportId: string,
  ): Promise<ExportDownload> {
    reply.header('cache-control', NO_STORE);
    return this.exports.download(seatOf(request, projectId), exportId);
  }
}
