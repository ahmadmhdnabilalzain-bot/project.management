import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CurrentPrincipal } from '../../platform/authz/current-principal.decorator.js';
import {
  getRequestPrincipal,
  RequirePermission,
  type RequestPrincipal,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import {
  assignObservationRequestSchema,
  type AssignObservationRequest,
  assignObservationRoute,
  closeObservationRoute,
  editObservationRequestSchema,
  type EditObservationRequest,
  editObservationRoute,
  getObservationRoute,
  listObservationsRoute,
  OBSERVATION_ASSIGN_PATH,
  OBSERVATION_CLOSE_PATH,
  OBSERVATION_DONE_PATH,
  OBSERVATION_SEND_BACK_PATH,
  OBSERVATIONS_PATH,
  raiseObservationRequestSchema,
  type RaiseObservationRequest,
  raiseObservationRoute,
  reportObservationDoneRoute,
  sendBackObservationRoute,
  sendBackRequestSchema,
  type SendBackRequest,
} from './observation.contract.js';
import { ObservationReading } from './observation.reading.js';
import { ObservationService, type Target } from './observation.service.js';
import { anywhere } from './observation.visibility.js';
import { runOnce } from './training.command.js';
import { listQuerySchema, type ListQuery, uuidParamSchema } from './training.contract.js';
import { trainingScope } from './training.shared.js';

const uuid = new ZodValidationPipe(uuidParamSchema);

/** "May the caller do this anywhere here": the service then decides on the place of the row. */
const somewhere =
  (permission: Permission): ResourceResolver =>
  (request) => {
    const principal = getRequestPrincipal(request);
    const project = z.uuid().safeParse((request.params as { projectId?: string }).projectId);
    if (principal === undefined || !project.success) return undefined;
    return anywhere(principal, project.data, permission);
  };

@Controller()
export class ObservationController {
  constructor(
    @Inject(ObservationService) private readonly service: ObservationService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listObservationsRoute)
  @RequirePermission('hse_observation:view', somewhere('hse_observation:view'))
  async list(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Param('projectId', uuid) projectId: string,
    @Query(new ZodValidationPipe(listQuerySchema)) page: ListQuery,
  ) {
    const reading = new ObservationReading(this.database);
    const { items, nextCursor } = await reading.list(principal, projectId, page);
    return { data: [...items], page: { limit: page.limit, nextCursor } };
  }

  @Route(getObservationRoute)
  @RequirePermission('hse_observation:view', somewhere('hse_observation:view'))
  async get(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
  ) {
    const reading = new ObservationReading(this.database);
    const found = await reading.get(principal, projectId, observationId);
    reply.header('etag', formatRowVersionEtag(found.rowVersion));
    return found;
  }

  @Route(raiseObservationRoute)
  @RequirePermission('hse_observation:create', somewhere('hse_observation:create'))
  raise(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Body(new ZodValidationPipe(raiseObservationRequestSchema)) body: RaiseObservationRequest,
  ) {
    const command = { principal, request, reply, projectId, pathParams: {} };
    return runOnce(
      this.idempotency,
      { ...command, routeTemplate: OBSERVATIONS_PATH, status: 201 },
      (tx) => this.service.raiseIn(tx, principal, projectId, body),
    );
  }

  @Route(editObservationRoute)
  @RequirePermission('hse_observation:edit', somewhere('hse_observation:edit'))
  async edit(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Headers('if-match') ifMatch: string | undefined,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
    @Body(new ZodValidationPipe(editObservationRequestSchema)) body: EditObservationRequest,
  ) {
    const expected = parseIfMatch(ifMatch);
    const after = await this.database.withScope(trainingScope(principal, projectId), (tx) =>
      this.service.editIn(tx, { principal, projectId, observationId }, body, expected),
    );
    reply.header('etag', formatRowVersionEtag(after.rowVersion));
    return after;
  }

  @Route(assignObservationRoute)
  @RequirePermission('hse_observation:assign', somewhere('hse_observation:assign'))
  assign(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
    @Body(new ZodValidationPipe(assignObservationRequestSchema)) body: AssignObservationRequest,
  ) {
    const target = { principal, projectId, observationId };
    return this.once(target, request, reply, OBSERVATION_ASSIGN_PATH, (tx) =>
      this.service.assignIn(tx, target, body),
    );
  }

  @Route(reportObservationDoneRoute)
  @RequirePermission('hse_observation:edit', somewhere('hse_observation:edit'))
  done(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
  ) {
    const target = { principal, projectId, observationId };
    return this.once(target, request, reply, OBSERVATION_DONE_PATH, (tx) =>
      this.service.doneIn(tx, target),
    );
  }

  @Route(closeObservationRoute)
  @RequirePermission('hse_observation:close', somewhere('hse_observation:close'))
  close(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
  ) {
    const target = { principal, projectId, observationId };
    return this.once(target, request, reply, OBSERVATION_CLOSE_PATH, (tx) =>
      this.service.closeIn(tx, target),
    );
  }

  @Route(sendBackObservationRoute)
  @RequirePermission('hse_observation:close', somewhere('hse_observation:close'))
  sendBack(
    @CurrentPrincipal() principal: RequestPrincipal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', uuid) projectId: string,
    @Param('observationId', uuid) observationId: string,
    @Body(new ZodValidationPipe(sendBackRequestSchema)) body: SendBackRequest,
  ) {
    const target = { principal, projectId, observationId };
    return this.once(target, request, reply, OBSERVATION_SEND_BACK_PATH, (tx) =>
      this.service.sendBackIn(tx, target, body),
    );
  }

  private once<T>(
    { principal, projectId, observationId }: Target,
    request: FastifyRequest,
    reply: FastifyReply,
    routeTemplate: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const command = { principal, request, reply, projectId, pathParams: { observationId } };
    return runOnce(this.idempotency, { ...command, routeTemplate, status: 200 }, work);
  }
}
