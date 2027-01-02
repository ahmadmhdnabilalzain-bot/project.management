/**
 * Naming another owner of the programme. Two doors onto one change, because a company route holds
 * company roles only and a project route holds seats: the client's representative comes through
 * the project, the host's administrator through the company.
 */
import { Body, Controller, Headers, Inject, Param, Req, Res } from '@nestjs/common';
import {
  changeProgrammeOwnerAsHostRoute,
  type ChangeProgrammeOwner,
  changeProgrammeOwnerRoute,
  changeProgrammeOwnerSchema,
  type RouteContract,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CompanyRoute, RequirePermission } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { planResource } from '../progress/plan.resource.js';
import { projectRegisterResource } from '../tenancy/project-setup.resource.js';
import { runProgrammeCommand } from './programme.commands.js';
import { ProgrammeOwnerService } from './programme-owner.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const bodyPipe = new ZodValidationPipe(changeProgrammeOwnerSchema);

interface Request {
  readonly route: RouteContract;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly ifMatch: string | undefined;
  readonly body: ChangeProgrammeOwner;
}

@Controller()
export class ProgrammeOwnerController {
  constructor(
    @Inject(ProgrammeOwnerService) private readonly service: ProgrammeOwnerService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(changeProgrammeOwnerRoute)
  @RequirePermission('schedule:assign_owner', planResource)
  async byClient(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(bodyPipe) body: ChangeProgrammeOwner,
  ): Promise<unknown> {
    const route = changeProgrammeOwnerRoute;
    return this.change({ route, request, reply, projectId, ifMatch, body });
  }

  /** The right of the one who removes and replaces the companies of a project. */
  @Route(changeProgrammeOwnerAsHostRoute)
  @CompanyRoute()
  @RequirePermission('participant:remove', projectRegisterResource)
  async byHost(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(bodyPipe) body: ChangeProgrammeOwner,
  ): Promise<unknown> {
    const route = changeProgrammeOwnerAsHostRoute;
    return this.change({ route, request, reply, projectId, ifMatch, body });
  }

  private change({ route, request, reply, projectId, ifMatch, body }: Request): Promise<unknown> {
    const expectedVersion = parseIfMatch(ifMatch);
    return runProgrammeCommand(this.idempotency, request, reply, {
      route,
      status: 200,
      params: { projectId },
      body: { expectedVersion, ...body },
      work: async (tx, caller) => {
        const receipt = await this.service.change(tx, caller, {
          projectId,
          expectedVersion,
          ownerOrgId: body.ownerOrgId,
        });
        return { body: receipt, rowVersion: receipt.rowVersion };
      },
    });
  }
}
