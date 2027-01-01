import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createDeviationRoute,
  createDeviationSchema,
  type CreateDeviation,
  type DeviationDetail,
  type DeviationList,
  deviationListQuerySchema,
  type DeviationListQuery,
  type DeviationReason,
  deviationReasonSchema,
  editDeviationRoute,
  editDeviationSchema,
  type EditDeviation,
  getDeviationRoute,
  listDeviationsRoute,
  startDeviationAssessmentRoute,
  startDeviationAssessmentSchema,
  type StartDeviationAssessment,
  supersedeDeviationRoute,
  withdrawDeviationRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { VariationCommands } from '../variation.commands.js';
import { send, variationRequest } from '../variation.http.js';
import { DeviationAssessmentService } from './deviation-assessment.service.js';
import { DeviationService } from './deviation.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('deviations', 'createdAt asc,id asc');

/** Each permission depends on the company's place on the project, so the service decides. */
@Controller()
export class DeviationController {
  constructor(
    @Inject(DeviationService) private readonly deviations: DeviationService,
    @Inject(VariationCommands) private readonly commands: VariationCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(DeviationAssessmentService) private readonly assessments: DeviationAssessmentService,
  ) {}

  @Route(listDeviationsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(deviationListQuerySchema)) query: DeviationListQuery,
  ): Promise<DeviationList> {
    const { caller, scope } = variationRequest(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.deviations.list(tx, caller, filter, after, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getDeviationRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deviationId', idPipe) id: string,
  ): Promise<DeviationDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.deviations.get(tx, caller, id),
    );
    return tagged(reply, detail);
  }

  @Route(createDeviationRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createDeviationSchema)) body: CreateDeviation,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: createDeviationRoute.path,
      params: {},
      body,
      status: 201,
      permission: 'deviation:create',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.deviations.create(tx, caller, body),
      ),
    );
  }

  @Route(editDeviationRoute)
  @AuthorisedInService()
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deviationId', idPipe) id: string,
    @Body(new ZodValidationPipe(editDeviationSchema)) body: EditDeviation,
  ): Promise<DeviationDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, (tx) =>
      this.deviations.edit(tx, caller, id, body, ifMatch),
    );
    return tagged(reply, detail);
  }

  @Route(withdrawDeviationRoute)
  @AuthorisedInService()
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deviationId', idPipe) id: string,
    @Body(new ZodValidationPipe(deviationReasonSchema)) body: DeviationReason,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: withdrawDeviationRoute.path,
      params: { deviationId: id },
      body,
      status: 200,
      permission: 'deviation:edit',
    } as const;
    return send(
      reply,
      // Read inside: a replay carries the version the row had before the step.
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.deviations.withdraw(tx, caller, id, body, parseIfMatch(request.headers['if-match'])),
      ),
    );
  }

  @Route(supersedeDeviationRoute)
  @AuthorisedInService()
  async supersede(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deviationId', idPipe) id: string,
    @Body(new ZodValidationPipe(deviationReasonSchema)) body: DeviationReason,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: supersedeDeviationRoute.path,
      params: { deviationId: id },
      body,
      status: 200,
      permission: 'deviation:review',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.deviations.supersede(tx, caller, id, body, parseIfMatch(request.headers['if-match'])),
      ),
    );
  }

  @Route(startDeviationAssessmentRoute)
  @AuthorisedInService()
  async startAssessment(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('deviationId', idPipe) id: string,
    @Body(new ZodValidationPipe(startDeviationAssessmentSchema)) body: StartDeviationAssessment,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: startDeviationAssessmentRoute.path,
      params: { deviationId: id },
      body,
      status: 200,
      permission: 'deviation:review',
    } as const;
    return send(
      reply,
      // Read inside: a replay carries the version the row had before the step.
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.assessments.start(tx, caller, id, body, parseIfMatch(request.headers['if-match'])),
      ),
    );
  }
}

function tagged(reply: FastifyReply, detail: DeviationDetail): DeviationDetail {
  reply.header('etag', formatRowVersionEtag(detail.rowVersion));
  return detail;
}
