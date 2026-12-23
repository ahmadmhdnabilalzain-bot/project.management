import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  importStructureRoute,
  PROBLEM_CODES,
  previewStructureImportRoute,
  registerProjectIdSchema,
  type StructureFileUpload,
  structureFileSchema,
  type StructureImported,
  type StructurePreview,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { DomainError } from '../../platform/errors/domain-error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { StructureRefused } from '../project-structure/import/import-structure.js';
import { StructureImport } from '../project-structure/import/structure-import.js';
import { actorOf } from './actor.js';
import { createdOnce } from './company-command.js';
import { TenancyNotFoundError } from './domain/tenancy.errors.js';
import { projectRegisterResource } from './project-setup.resource.js';

const projectPipe = new ZodValidationPipe(registerProjectIdSchema);
const filePipe = new ZodValidationPipe(structureFileSchema);

function hostAdministratorOf(request: FastifyRequest) {
  const actor = actorOf(request);
  if (!actor.isHostAdmin) {
    throw new DomainError(
      PROBLEM_CODES.forbidden,
      403,
      "Only the host's administrator imports a project's structure.",
    );
  }
  return actor;
}

/** A project's work packages and locations from a file (set-up). */
@Controller()
export class StructureImportController {
  constructor(
    @Inject(StructureImport) private readonly imports: StructureImport,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(previewStructureImportRoute)
  // A question, not a change.
  @HttpCode(200)
  @CompanyRoute()
  @RequirePermission('project:edit', projectRegisterResource)
  async preview(
    @Req() request: FastifyRequest,
    @Param('projectId', projectPipe) projectId: string,
    @Body(filePipe) body: StructureFileUpload,
  ): Promise<StructurePreview> {
    const actor = hostAdministratorOf(request);
    const bytes = Buffer.from(body.content, 'base64');
    const preview = await this.imports.preview(actor, projectId, bytes);
    if (preview === undefined) throw new TenancyNotFoundError('Project');
    return preview;
  }

  @Route(importStructureRoute)
  @CompanyRoute()
  @RequirePermission('project:edit', projectRegisterResource)
  async importFile(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', projectPipe) projectId: string,
    @Body(filePipe) body: StructureFileUpload,
  ): Promise<StructureImported> {
    const actor = hostAdministratorOf(request);
    const command = {
      request,
      reply,
      route: importStructureRoute,
      pathParams: { projectId },
      body,
      scope: { tenantId: actor.tenantId, projectId },
    };
    return createdOnce(this.idempotency, command, async (tx) => {
      const bytes = Buffer.from(body.content, 'base64');
      let done;
      try {
        done = await this.imports.importIn(tx, actor, projectId, bytes);
      } catch (error) {
        if (!(error instanceof StructureRefused)) throw error;
        throw new DomainError(PROBLEM_CODES.validationFailed, 422, error.message, {
          cause: error,
        });
      }
      if (done === undefined) throw new TenancyNotFoundError('Project');
      return done;
    });
  }
}
