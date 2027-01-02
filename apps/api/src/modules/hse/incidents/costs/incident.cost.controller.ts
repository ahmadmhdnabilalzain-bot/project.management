import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AddIncidentCost,
  addIncidentCostRoute,
  addIncidentCostSchema,
  type ChangeIncidentCost,
  changeIncidentCostRoute,
  changeIncidentCostSchema,
  type IncidentCost,
  type IncidentCostList,
  listIncidentCostsRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../../platform/concurrency/index.js';
import { Database } from '../../../../platform/database/database.js';
import type { RequestScope } from '../../../../platform/database/scope-transaction.js';
import { Route } from '../../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../../platform/http/zod-validation.pipe.js';
import {
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
} from '../../../../platform/idempotency/index.js';
import { IdempotentCommands } from '../../hse.commands.js';
import { anywhereRoute } from '../../hse.resource.js';
import { callerOf } from '../incident.caller.js';
import { type CostCaller, IncidentCostService } from './incident.cost.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

function costCallerOf(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: CostCaller; readonly scope: RequestScope } {
  const { caller, scope } = callerOf(request, projectId);
  return { caller: { ...caller, participantId: scope.participantId }, scope };
}

/** What an incident costs: added with a key, corrected or withdrawn with the entry's version. */
@Controller()
export class IncidentCostController {
  constructor(
    @Inject(IncidentCostService) private readonly costs: IncidentCostService,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listIncidentCostsRoute)
  @RequirePermission('incident_cost:view', anywhereRoute('incident_cost:view'))
  list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
  ): Promise<IncidentCostList> {
    const { caller, scope } = costCallerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.costs.list(tx, caller, incidentId));
  }

  @Route(addIncidentCostRoute)
  @RequirePermission('incident_cost:edit', anywhereRoute('incident_cost:edit'))
  async add(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Body(new ZodValidationPipe(addIncidentCostSchema)) body: AddIncidentCost,
  ): Promise<IncidentCost> {
    const { caller, scope } = costCallerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const commands = new IdempotentCommands<IncidentCost>(
      (tx, _reader, id) => this.costs.one(tx, caller, incidentId, id),
      this.idempotency,
    );
    const answered = await commands.run({
      caller,
      scope,
      keyHeader: Array.isArray(header) ? header[0] : header,
      route: { template: addIncidentCostRoute.path, params: { incidentId } },
      body,
      status: 201,
      authorise: (tx) => this.costs.assertMayAdd(tx, caller, incidentId),
      work: (tx) => this.costs.add(tx, caller, incidentId, body),
    });
    reply.status(answered.status);
    void reply.headers(answered.headers);
    return answered.body;
  }

  @Route(changeIncidentCostRoute)
  @RequirePermission('incident_cost:edit', anywhereRoute('incident_cost:edit'))
  async change(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('incidentId', idPipe) incidentId: string,
    @Param('entryId', idPipe) entryId: string,
    @Body(new ZodValidationPipe(changeIncidentCostSchema)) body: ChangeIncidentCost,
  ): Promise<IncidentCost> {
    const { caller, scope } = costCallerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const entry = await this.database.withScope(scope, (tx) =>
      this.costs.change(tx, { caller, incidentId, entryId, expectedRowVersion }, body),
    );
    void reply.header('etag', formatRowVersionEtag(entry.rowVersion));
    return entry;
  }
}
