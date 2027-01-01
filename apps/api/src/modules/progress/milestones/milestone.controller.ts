import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type CertifyMilestone,
  certifyMilestoneRoute,
  certifyMilestoneSchema,
  type CreateMilestone,
  createMilestoneRoute,
  createMilestoneSchema,
  listMilestonesRoute,
  type Milestone,
  type MilestoneList,
  type UpdateMilestone,
  updateMilestoneRoute,
  updateMilestoneSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { IdempotencyService } from '../../../platform/idempotency/index.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { commandRequest, readerOf, send } from '../plan-http.js';
import { runPlanCommand } from '../plan.commands.js';
import { milestoneResource } from '../plan.resource.js';
import { MilestoneService } from './milestone.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/**
 * HTTP transport of the milestones: identify, parse, call, shape. The main contractor keeps them,
 * the consultant certifies them, and both and the client read them.
 */
@Controller()
export class MilestoneController {
  constructor(
    @Inject(MilestoneService) private readonly service: MilestoneService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listMilestonesRoute)
  @RequirePermission('milestone:view', milestoneResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<MilestoneList> {
    const { tenantId } = readerOf(request);
    return this.database.withScope({ tenantId, projectId }, (tx) =>
      this.service.list(tx, projectId),
    );
  }

  @Route(createMilestoneRoute)
  @RequirePermission('milestone:edit', milestoneResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createMilestoneSchema)) body: CreateMilestone,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: createMilestoneRoute, params: {}, body, status: 201 },
      (tx) => this.service.create(tx, command.caller, projectId, body),
    );
    return send(reply, result);
  }

  @Route(updateMilestoneRoute)
  @RequirePermission('milestone:edit', milestoneResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('milestoneId', idPipe) id: string,
    @Body(new ZodValidationPipe(updateMilestoneSchema)) body: UpdateMilestone,
  ): Promise<Milestone> {
    const { caller, headers } = commandRequest(request, projectId);
    const expected = parseIfMatch(headers['if-match']);
    const milestone = await this.database.withScope(
      { tenantId: caller.tenantId, projectId },
      (tx) => this.service.update(tx, caller, projectId, id, body, expected),
    );
    reply.header('etag', formatRowVersionEtag(milestone.rowVersion));
    return milestone;
  }

  @Route(certifyMilestoneRoute)
  @RequirePermission('milestone:certify', milestoneResource)
  async certify(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('milestoneId', idPipe) id: string,
    @Body(new ZodValidationPipe(certifyMilestoneSchema)) body: CertifyMilestone,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: certifyMilestoneRoute, params: { milestoneId: id }, body, status: 200 },
      // Read inside the work: a replay returns the stored answer and re-checks no version.
      (tx) =>
        this.service.certify(
          tx,
          command.caller,
          projectId,
          id,
          body,
          parseIfMatch(command.headers['if-match']),
        ),
    );
    return send(reply, result);
  }
}
