/** HTTP transport of the programme import. All of it is the main contractor's planners'. */
import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ApplyProgrammeImport,
  applyProgrammeImportRoute,
  applyProgrammeImportSchema,
  type CreateProgrammeImport,
  createProgrammeImportRoute,
  createProgrammeImportSchema,
  exportImportedProgrammeRoute,
  getProgrammeImportRoute,
  listProgrammeImportsRoute,
  type ProgrammeImport,
  type ProgrammeImportList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission, TakesACopy } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { ObjectStorage } from '../../platform/storage/object-storage.js';
import { planResource } from '../progress/plan.resource.js';
import { readProgrammeFile } from './import.files.js';
import { ProgrammeImportService } from './import.service.js';
import { callerOf, partyScope } from './programme.caller.js';
import { runProgrammeCommand } from './programme.commands.js';
import { constraintsNotKeptHeader, notKeptHeader } from './programme-export.headers.js';
import type { ProgrammeCaller } from './programme.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class ProgrammeImportController {
  constructor(
    @Inject(ProgrammeImportService) private readonly service: ProgrammeImportService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
  ) {}

  @Route(createProgrammeImportRoute)
  @RequirePermission('schedule:import', planResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createProgrammeImportSchema)) body: CreateProgrammeImport,
  ): Promise<unknown> {
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: createProgrammeImportRoute,
      status: 201,
      params: { projectId },
      body,
      work: async (tx, caller) => ({
        body: await this.service.create(tx, caller, projectId, body),
      }),
    });
  }

  @Route(listProgrammeImportsRoute)
  @RequirePermission('schedule:import', planResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ProgrammeImportList> {
    const caller = callerOf(request);
    return this.database.withScope(partyScope(caller, projectId), (tx) =>
      this.service.list(tx, caller, projectId),
    );
  }

  @Route(getProgrammeImportRoute)
  @RequirePermission('schedule:import', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) importId: string,
  ): Promise<ProgrammeImport> {
    return this.database.withScope(partyScope(callerOf(request), projectId), (tx) =>
      this.service.get(tx, projectId, importId),
    );
  }

  @Route(applyProgrammeImportRoute)
  @RequirePermission('schedule:import', planResource)
  async apply(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) importId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(applyProgrammeImportSchema)) body: ApplyProgrammeImport,
  ): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    const file = await this.deferred(callerOf(request), projectId, importId, body.attachmentId);
    await runProgrammeCommand(this.idempotency, request, reply, {
      route: applyProgrammeImportRoute,
      status: 200,
      params: { projectId, importId },
      body: { version, apply: body },
      work: async (tx, caller) => {
        const applied = await this.service.apply(
          tx,
          caller,
          projectId,
          importId,
          version,
          body,
          file(),
        );
        // Kept for a repeat as the id alone: a report of every loss is larger than a stored
        // answer may be, and it stands on the import's row.
        return { body: { id: applied.result.id }, rowVersion: applied.rowVersion };
      },
    });
    return this.get(request, projectId, importId);
  }

  @Route(exportImportedProgrammeRoute)
  @TakesACopy()
  @RequirePermission('schedule:import', planResource)
  async export(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) importId: string,
  ): Promise<Buffer> {
    const caller = callerOf(request);
    const { source, storageKey } = await this.database.withScope(
      partyScope(caller, projectId),
      async (tx) => ({
        source: await this.service.forExport(tx, caller, projectId, importId),
        storageKey: await this.service.fileOf(tx, projectId, importId, null),
      }),
    );
    const original = await readProgrammeFile(this.storage, storageKey);
    const { bytes, notKept } = ProgrammeImportService.writeBack(source, original);
    reply.header('content-type', 'application/octet-stream');
    reply.headers(notKeptHeader(notKept));
    reply.headers(constraintsNotKeptHeader(source.format, source.programme));
    reply.header('content-disposition', `attachment; filename="programme.${source.format}"`);
    return Buffer.from(bytes);
  }

  /**
   * Reads the file before the command's transaction. A file that cannot be read is reported only
   * when the command really runs, so that a repeated request still gets its stored answer.
   */
  private async deferred(
    caller: ProgrammeCaller,
    projectId: string,
    importId: string,
    attachmentId: string,
  ): Promise<() => Uint8Array> {
    try {
      const key = await this.database.withScope(partyScope(caller, projectId), (tx) =>
        this.service.fileOf(tx, projectId, importId, attachmentId),
      );
      const bytes = await readProgrammeFile(this.storage, key);
      return () => bytes;
    } catch (error) {
      return (): never => {
        throw error;
      };
    }
  }
}
