/** HTTP transport of the saved versions. */
import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  compareProgrammeVersionRoute,
  listProgrammeVersionsRoute,
  type ProgrammeComparison,
  type ProgrammeVersions,
  type SaveProgrammeVersion,
  saveProgrammeVersionRoute,
  saveProgrammeVersionSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planResource } from '../progress/plan.resource.js';
import { callerOf } from './programme.caller.js';
import { runProgrammeCommand } from './programme.commands.js';
import { ProgrammeVersionService } from './version.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

@Controller()
export class ProgrammeVersionController {
  constructor(
    @Inject(ProgrammeVersionService) private readonly service: ProgrammeVersionService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(saveProgrammeVersionRoute)
  @RequirePermission('schedule:edit', planResource)
  async save(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(saveProgrammeVersionSchema)) body: SaveProgrammeVersion,
  ): Promise<unknown> {
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: saveProgrammeVersionRoute,
      status: 201,
      params: { projectId },
      body,
      work: async (tx, caller) => ({
        body: await this.service.save(tx, caller, projectId, body),
      }),
    });
  }

  @Route(listProgrammeVersionsRoute)
  @RequirePermission('schedule:view', planResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ProgrammeVersions> {
    const caller = callerOf(request);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => ({
      versions: await this.service.list(tx, caller, projectId),
    }));
  }

  @Route(compareProgrammeVersionRoute)
  @RequirePermission('schedule:view', planResource)
  async compare(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('versionId', idPipe) versionId: string,
  ): Promise<ProgrammeComparison> {
    const caller = callerOf(request);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, (tx) =>
      this.service.compare(tx, caller, projectId, versionId),
    );
  }
}
