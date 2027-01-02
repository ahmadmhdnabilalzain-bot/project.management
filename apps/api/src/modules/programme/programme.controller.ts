import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  changeProgrammeRoute,
  type ChangeProgramme,
  changeProgrammeSchema,
  createProgrammeRoute,
  type CreateProgramme,
  createProgrammeSchema,
  getProgrammeRoute,
  type Programme,
  listProgrammeNodesRoute,
  type ProgrammeNodes,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planResource } from '../progress/plan.resource.js';
import { callerOf } from './programme.caller.js';
import { runProgrammeCommand } from './programme.commands.js';
import { ProgrammeService } from './programme.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/**
 * HTTP transport of the programme. It is the main contractor's, like the baseline: the same
 * resource decides who reads and writes it.
 */
@Controller()
export class ProgrammeController {
  constructor(
    @Inject(ProgrammeService) private readonly service: ProgrammeService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listProgrammeNodesRoute)
  @RequirePermission('schedule:view', planResource)
  async nodes(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ProgrammeNodes> {
    const caller = callerOf(request);
    return this.database.withScope({ tenantId: caller.tenantId, projectId }, async (tx) => ({
      nodes: await this.service.nodesFor(tx, caller, projectId),
    }));
  }

  @Route(getProgrammeRoute)
  @RequirePermission('schedule:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<Programme> {
    const caller = callerOf(request);
    const programme = await this.database.withScope(
      { tenantId: caller.tenantId, projectId },
      (tx) => this.service.get(tx, caller, projectId),
    );
    reply.header('etag', formatRowVersionEtag(programme.rowVersion));
    return programme;
  }

  @Route(createProgrammeRoute)
  @RequirePermission('schedule:edit', planResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createProgrammeSchema)) body: CreateProgramme,
  ): Promise<unknown> {
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: createProgrammeRoute,
      status: 201,
      params: { projectId },
      body,
      work: async (tx, caller) => {
        const receipt = await this.service.create(tx, caller, projectId, body);
        return { body: receipt, rowVersion: receipt.rowVersion };
      },
    });
  }

  @Route(changeProgrammeRoute)
  @RequirePermission('schedule:edit', planResource)
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(changeProgrammeSchema)) body: ChangeProgramme,
  ): Promise<unknown> {
    const version = parseIfMatch(ifMatch);
    return runProgrammeCommand(this.idempotency, request, reply, {
      route: changeProgrammeRoute,
      status: 200,
      params: { projectId },
      body: { version, change: body },
      work: async (tx, caller) => {
        const receipt = await this.service.change(tx, caller, projectId, version, body);
        return { body: receipt, rowVersion: receipt.rowVersion };
      },
    });
  }
}
