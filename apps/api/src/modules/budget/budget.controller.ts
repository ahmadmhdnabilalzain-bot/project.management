import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type Budget,
  createCostCodeRoute,
  createCostCodeSchema,
  type CreateCostCode,
  getBudgetRoute,
  putCommitmentsRoute,
  putCommitmentsSchema,
  type PutCommitments,
  updateCostCodeRoute,
  updateCostCodeSchema,
  type UpdateCostCode,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AuthorisedInService,
  getRequestPrincipal,
  getRequestScope,
} from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { BudgetCommands } from './budget.commands.js';
import type { BudgetCaller } from './budget.decisions.js';
import { budgetNotFound } from './budget.errors.js';
import { BudgetService } from './budget.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** `404` unless the caller is a participant of the project the path names. */
function budgetRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: BudgetCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw budgetNotFound();
  if (scope.projectId !== projectId) throw budgetNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** Each permission is for the caller's own company, so the services decide. */
@Controller()
export class BudgetController {
  constructor(
    @Inject(BudgetService) private readonly budgets: BudgetService,
    @Inject(BudgetCommands) private readonly commands: BudgetCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getBudgetRoute)
  @AuthorisedInService()
  async read(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<Budget> {
    const { caller, scope } = budgetRequest(request, projectId);
    const budget = await this.database.withScope(scope, (tx) => this.budgets.read(tx, caller));
    // Amounts are never cached on the way to the caller.
    reply.header('cache-control', 'no-store');
    return budget;
  }

  @Route(createCostCodeRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createCostCodeSchema)) body: CreateCostCode,
  ): Promise<unknown> {
    const command = { ...budgetRequest(request, projectId), headers: request.headers };
    const { response, replayed } = await this.commands.create(command, body);
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }

  @Route(updateCostCodeRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('codeId', idPipe) codeId: string,
    @Body(new ZodValidationPipe(updateCostCodeSchema)) body: UpdateCostCode,
  ): Promise<void> {
    const version = parseIfMatch(request.headers['if-match']);
    await this.stored(request, reply, projectId, (tx, caller) =>
      this.budgets.update(tx, caller, codeId, body, version),
    );
  }

  @Route(putCommitmentsRoute)
  @AuthorisedInService()
  async commit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('codeId', idPipe) codeId: string,
    @Body(new ZodValidationPipe(putCommitmentsSchema)) body: PutCommitments,
  ): Promise<void> {
    const version = parseIfMatch(request.headers['if-match']);
    await this.stored(request, reply, projectId, (tx, caller) =>
      this.budgets.commit(tx, caller, codeId, body, version),
    );
  }

  private async stored(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    work: (tx: TenantTransaction, caller: BudgetCaller) => Promise<number>,
  ): Promise<void> {
    const { caller, scope } = budgetRequest(request, projectId);
    const version = await this.database.withScope(scope, (tx) => work(tx, caller));
    reply.status(204);
    reply.header('etag', formatRowVersionEtag(version));
  }
}
