import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type BaselineImport,
  commitBaselineImportRoute,
  type CreateBaselineImport,
  createBaselineImportRoute,
  createBaselineImportSchema,
  getBaselineImportRoute,
  type ValidateBaselineImport,
  validateBaselineImportRoute,
  validateBaselineImportSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { Database } from '../../../platform/database/database.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { ObjectStorage } from '../../../platform/storage/object-storage.js';
import { commandRequest, send } from '../plan-http.js';
import { runPlanCommand } from '../plan.commands.js';
import { planResource } from '../plan.resource.js';
import { readImportFile } from './import.files.js';
import { BaselineImportService } from './import.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the baseline import. */
@Controller()
export class BaselineImportController {
  constructor(
    @Inject(BaselineImportService) private readonly service: BaselineImportService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(ObjectStorage) private readonly storage: ObjectStorage,
  ) {}

  @Route(createBaselineImportRoute)
  @RequirePermission('schedule:import', planResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createBaselineImportSchema)) body: CreateBaselineImport,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: createBaselineImportRoute, params: {}, body, status: 201 },
      (tx) => this.service.create(tx, command.caller, projectId, body),
    );
    return send(reply, result);
  }

  @Route(getBaselineImportRoute)
  @RequirePermission('schedule:import', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) id: string,
  ): Promise<BaselineImport> {
    const { tenantId } = commandRequest(request, projectId).caller;
    return this.database.withScope({ tenantId, projectId }, (tx) =>
      this.service.get(tx, projectId, id),
    );
  }

  @Route(validateBaselineImportRoute)
  @RequirePermission('schedule:import', planResource)
  async validate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) id: string,
    @Body(new ZodValidationPipe(validateBaselineImportSchema)) body: ValidateBaselineImport,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const file = await this.file(command.caller.tenantId, projectId, id, body.attachmentId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: validateBaselineImportRoute, params: { importId: id }, body, status: 200 },
      (tx) => this.service.validate(tx, command.caller, projectId, id, body.attachmentId, file()),
    );
    return send(reply, result);
  }

  @Route(commitBaselineImportRoute)
  @RequirePermission('schedule:import', planResource)
  async commit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('importId', idPipe) id: string,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const file = await this.file(command.caller.tenantId, projectId, id, null);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: commitBaselineImportRoute, params: { importId: id }, body: null, status: 200 },
      (tx) => this.service.commit(tx, command.caller, projectId, id, file()),
    );
    return send(reply, result);
  }

  /**
   * Reads the file before the command's transaction. A file that cannot be read is reported only
   * when the command really runs, so that a repeated request still gets its stored answer.
   */
  private async file(
    tenantId: string,
    projectId: string,
    importId: string,
    attachmentId: string | null,
  ) {
    try {
      const { storageKey } = await this.database.withScope({ tenantId, projectId }, (tx) =>
        this.service.fileOf(tx, projectId, importId, attachmentId),
      );
      const content = await readImportFile(this.storage, storageKey);
      return () => content;
    } catch (error) {
      return (): never => {
        throw error;
      };
    }
  }
}
