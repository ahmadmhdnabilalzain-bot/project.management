import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import { RequirePermission, type RequestPrincipal } from '../../platform/authz/index.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { InductionService } from './induction.service.js';
import { runOnce } from './training.command.js';
import {
  closeInductionRoute,
  correctResultRequestSchema,
  type CorrectResultRequest,
  correctResultRoute,
  createInductionRequestSchema,
  type CreateInductionRequest,
  createInductionRoute,
  INDUCTION_CLOSE_PATH,
  INDUCTION_CORRECTIONS_PATH,
  INDUCTION_RESULTS_PATH,
  INDUCTIONS_PATH,
  listInductionsRoute,
  listQuerySchema,
  type ListQuery,
  listResultsRoute,
  recordResultsRequestSchema,
  type RecordResultsRequest,
  recordResultsRoute,
  uuidParamSchema,
} from './training.contract.js';
import { inductionResource, ownProjectResource } from './training.resource.js';

const uuid = new ZodValidationPipe(uuidParamSchema);
const query = new ZodValidationPipe(listQuerySchema);

@Controller()
export class InductionController {
  constructor(
    @Inject(InductionService) private readonly service: InductionService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listInductionsRoute)
  @RequirePermission('tbt:view', ownProjectResource)
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Query(query) page: ListQuery,
  ) {
    const { items, nextCursor } = await this.service.list(principal, projectId, page);
    return { data: [...items], page: { limit: page.limit, nextCursor } };
  }

  @Route(createInductionRoute)
  @RequirePermission('tbt:create', ownProjectResource)
  create(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Body(new ZodValidationPipe(createInductionRequestSchema)) body: CreateInductionRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: {} };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: INDUCTIONS_PATH, status: 201 },
      (tx) => this.service.createIn(tx, principal, projectId, body),
    );
  }

  @Route(recordResultsRoute)
  @RequirePermission('tbt:record_attendance', inductionResource)
  record(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
    @Body(new ZodValidationPipe(recordResultsRequestSchema)) body: RecordResultsRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: { sessionId } };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: INDUCTION_RESULTS_PATH, status: 200 },
      (tx) => this.service.recordResultsIn(tx, principal, projectId, sessionId, body),
    );
  }

  @Route(closeInductionRoute)
  @RequirePermission('tbt:edit', inductionResource)
  close(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
  ) {
    const command = { principal, request, reply, projectId, pathParams: { sessionId } };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: INDUCTION_CLOSE_PATH, status: 200 },
      (tx) => this.service.closeIn(tx, principal, projectId, sessionId),
    );
  }

  // Changing what was recorded, after closing too, is the safety staff's act, not the presenter's.
  @Route(correctResultRoute)
  @RequirePermission('tbt:edit', inductionResource)
  correct(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
    @Param('resultId', uuid) resultId: string,
    @Body(new ZodValidationPipe(correctResultRequestSchema)) body: CorrectResultRequest,
  ) {
    const ids = { sessionId, resultId };
    const command = { principal, request, reply, projectId, pathParams: ids };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: INDUCTION_CORRECTIONS_PATH, status: 201 },
      (tx) => this.service.correctIn(tx, principal, projectId, ids, body),
    );
  }

  @Route(listResultsRoute)
  @RequirePermission('tbt:view_attendance', ownProjectResource)
  async results(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Param('sessionId', uuid) sessionId: string,
    @Query(query) page: ListQuery,
  ) {
    const rows = await this.service.listResults(principal, projectId, sessionId, page);
    return { data: [...rows.items], page: { limit: page.limit, nextCursor: rows.nextCursor } };
  }
}
