import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ActionDone,
  actionDoneRoute,
  actionDoneSchema,
  type AddAction,
  addActionRoute,
  addActionSchema,
  type Effectiveness,
  effectivenessRoute,
  effectivenessSchema,
  type IncidentAction,
  type IncidentActionList,
  listActionsRoute,
  type VerifyAction,
  verifyActionRoute,
  verifyActionSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER, IdempotencyService } from '../../../platform/idempotency/index.js';
import { IdempotentCommands } from '../hse.commands.js';
import { anywhereRoute } from '../hse.resource.js';
import { type ActionCommand, IncidentActionService } from './incident.action.service.js';
import { callerOf } from './incident.caller.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** The actions of an incident: added with a key, changed with the version of the action. */
@Controller()
export class IncidentActionController {
  constructor(
    @Inject(IncidentActionService) private readonly actions: IncidentActionService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listActionsRoute)
  @RequirePermission('incident:view', anywhereRoute('incident:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
  ): Promise<IncidentActionList> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.actions.list(tx, caller, incidentId));
  }

  @Route(addActionRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(addActionSchema)) body: AddAction,
  ): Promise<IncidentAction> {
    const { caller, scope } = callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const commands = new IdempotentCommands<IncidentAction>(
      (tx, reader, id) => this.actions.one(tx, reader, incidentId, id),
      this.idempotency,
    );
    const answered = await commands.run({
      caller,
      scope,
      keyHeader: Array.isArray(header) ? header[0] : header,
      route: { template: addActionRoute.path, params: { incidentId } },
      body,
      status: 201,
      authorise: (tx) => this.actions.assertMayAdd(tx, caller, incidentId),
      work: (tx) => this.actions.add(tx, caller, incidentId, body),
    });
    reply.status(answered.status);
    void reply.headers(answered.headers);
    return answered.body;
  }

  @Route(actionDoneRoute)
  @RequirePermission('incident_action:complete', anywhereRoute('incident_action:complete'))
  done(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('actionId', idPipe) actionId: string,
    @Body(new ZodValidationPipe(actionDoneSchema)) body: ActionDone,
  ): Promise<IncidentAction> {
    return this.step(request, { projectId, incidentId, actionId }, (tx, command) =>
      this.actions.done(tx, command, body),
    );
  }

  @Route(verifyActionRoute)
  @RequirePermission('incident:investigate', anywhereRoute('incident:investigate'))
  verify(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('actionId', idPipe) actionId: string,
    @Body(new ZodValidationPipe(verifyActionSchema)) body: VerifyAction,
  ): Promise<IncidentAction> {
    return this.step(request, { projectId, incidentId, actionId }, (tx, command) =>
      this.actions.verify(tx, command, body),
    );
  }

  @Route(effectivenessRoute)
  @RequirePermission('incident:close', anywhereRoute('incident:close'))
  effectiveness(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('actionId', idPipe) actionId: string,
    @Body(new ZodValidationPipe(effectivenessSchema)) body: Effectiveness,
  ): Promise<IncidentAction> {
    return this.step(request, { projectId, incidentId, actionId }, (tx, command) =>
      this.actions.effectiveness(tx, command, body),
    );
  }

  private step(
    request: FastifyRequest,
    ids: { projectId: string; incidentId: string; actionId: string },
    work: (tx: TenantTransaction, command: ActionCommand) => Promise<IncidentAction>,
  ): Promise<IncidentAction> {
    const { caller, scope } = callerOf(request, ids.projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const { incidentId, actionId } = ids;
    return this.database.withScope(scope, (tx) =>
      work(tx, { caller, incidentId, actionId, expectedRowVersion }),
    );
  }
}
