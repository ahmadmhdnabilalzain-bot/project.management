/** The programme as a file, built for any company that may read the programme (§7.2). */
import { Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  exportProgrammeBaselineRoute,
  exportProgrammeMspRoute,
  exportProgrammeXerRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, TakesACopy } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { planResource } from '../progress/plan.resource.js';
import { baselineFile } from './baseline.file.js';
import { callerOf } from './programme.caller.js';
import { constraintsNotKeptHeader, notKeptHeader } from './programme-export.headers.js';
import { buildFile, type ProgrammeFileFormat } from './programme.file.js';
import { ProgrammeService } from './programme.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

const CONTENT_TYPES = {
  xer: 'application/octet-stream',
  xml: 'application/xml; charset=utf-8',
} as const satisfies Record<ProgrammeFileFormat, string>;

@Controller()
export class ProgrammeExportController {
  constructor(
    @Inject(ProgrammeService) private readonly service: ProgrammeService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(exportProgrammeXerRoute)
  @TakesACopy()
  @RequirePermission('schedule:view', planResource)
  async xer(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<Buffer> {
    return this.file('xer', request, reply, projectId);
  }

  @Route(exportProgrammeMspRoute)
  @TakesACopy()
  @RequirePermission('schedule:view', planResource)
  async msp(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<Buffer> {
    return this.file('xml', request, reply, projectId);
  }

  /** The file of the baseline import; who may load a file may take this one. */
  @Route(exportProgrammeBaselineRoute)
  @TakesACopy()
  @RequirePermission('schedule:import', planResource)
  async baseline(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<string> {
    const caller = callerOf(request);
    const input = await this.database.withScope({ tenantId: caller.tenantId, projectId }, (tx) =>
      this.service.forBaseline(tx, caller, projectId),
    );
    const csv = baselineFile(input);
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="baseline-programme.csv"');
    return csv;
  }

  private async file(
    format: ProgrammeFileFormat,
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
  ): Promise<Buffer> {
    const caller = callerOf(request);
    const { programme, nodes } = await this.database.withScope(
      { tenantId: caller.tenantId, projectId },
      (tx) => this.service.forExport(tx, caller, projectId),
    );
    // Written after the transaction: a large programme must not hold it open.
    const { bytes, notKept } = buildFile(format, programme, nodes);
    reply.header('content-type', CONTENT_TYPES[format]);
    reply.headers(notKeptHeader(notKept));
    reply.headers(constraintsNotKeptHeader(format, programme));
    reply.header('content-disposition', `attachment; filename="programme.${format}"`);
    return Buffer.from(bytes);
  }
}
