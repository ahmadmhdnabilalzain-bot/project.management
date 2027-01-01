import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  closeRiskRoute,
  closeRiskSchema,
  type CloseRisk,
  createRiskRoute,
  createRiskSchema,
  type CreateRisk,
  getRiskCostRoute,
  getRiskRoute,
  listRisksRoute,
  putRiskCostRoute,
  reopenRiskRoute,
  type RiskCost,
  riskCostInputSchema,
  type RiskCostInput,
  type RiskDetail,
  type RiskList,
  shareRiskRoute,
  shareRiskSchema,
  type ShareRisk,
  updateRiskRoute,
  updateRiskSchema,
  type UpdateRisk,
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
import { RiskCostService } from './risk-cost.service.js';
import { RiskCommands } from './risk.commands.js';
import type { RiskCaller } from './risk.decisions.js';
import { riskNotFound } from './risk.errors.js';
import { RiskService } from './risk.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Amounts are never cached on the way to the caller. */
const NO_STORE = 'no-store';

/** `404` unless the caller is a participant of the project the path names. */
function riskRequest(
  request: FastifyRequest,
  projectId: string,
): { readonly caller: RiskCaller; readonly scope: RequestScope } {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  if (principal === undefined || scope?.participantId === undefined) throw riskNotFound();
  if (scope.projectId !== projectId) throw riskNotFound();
  return { caller: { principal, projectId, participantId: scope.participantId }, scope };
}

/** Each permission also depends on who owns the risk, so the services decide. */
@Controller()
export class RiskController {
  constructor(
    @Inject(RiskService) private readonly risks: RiskService,
    @Inject(RiskCommands) private readonly commands: RiskCommands,
    @Inject(RiskCostService) private readonly costs: RiskCostService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listRisksRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<RiskList> {
    const { caller, scope } = riskRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.risks.list(tx, caller));
  }

  @Route(createRiskRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createRiskSchema)) body: CreateRisk,
  ): Promise<unknown> {
    const command = { ...riskRequest(request, projectId), headers: request.headers };
    const { response, replayed } = await this.commands.create(command, body);
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }

  @Route(getRiskRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
  ): Promise<RiskDetail> {
    return this.answer(request, reply, projectId, (tx, caller) =>
      this.risks.get(tx, caller, riskId),
    );
  }

  @Route(updateRiskRoute)
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
    @Body(new ZodValidationPipe(updateRiskSchema)) body: UpdateRisk,
  ): Promise<RiskDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    return this.answer(request, reply, projectId, (tx, caller) =>
      this.risks.update(tx, caller, riskId, body, version),
    );
  }

  @Route(closeRiskRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
    @Body(new ZodValidationPipe(closeRiskSchema)) body: CloseRisk,
  ): Promise<RiskDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    return this.answer(request, reply, projectId, (tx, caller) =>
      this.risks.close(tx, caller, riskId, body, version),
    );
  }

  @Route(reopenRiskRoute)
  @HttpCode(200)
  @AuthorisedInService()
  async reopen(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
  ): Promise<RiskDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    return this.answer(request, reply, projectId, (tx, caller) =>
      this.risks.reopen(tx, caller, riskId, version),
    );
  }

  @Route(shareRiskRoute)
  @AuthorisedInService()
  async share(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
    @Body(new ZodValidationPipe(shareRiskSchema)) body: ShareRisk,
  ): Promise<RiskDetail> {
    return this.answer(request, reply, projectId, (tx, caller) =>
      this.risks.share(tx, caller, riskId, body),
    );
  }

  @Route(getRiskCostRoute)
  @AuthorisedInService()
  async cost(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
  ): Promise<RiskCost> {
    const { caller, scope } = riskRequest(request, projectId);
    const cost = await this.database.withScope(scope, (tx) => this.costs.read(tx, caller, riskId));
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(cost.rowVersion));
    return cost;
  }

  @Route(putRiskCostRoute)
  @AuthorisedInService()
  async setCost(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('riskId', idPipe) riskId: string,
    @Body(new ZodValidationPipe(riskCostInputSchema)) body: RiskCostInput,
  ): Promise<void> {
    const { caller, scope } = riskRequest(request, projectId);
    const header = request.headers['if-match'];
    const ifMatch = header === undefined ? undefined : parseIfMatch(header);
    const version = await this.database.withScope(scope, (tx) =>
      this.costs.write(tx, caller, riskId, body, ifMatch),
    );
    reply.status(204);
    reply.header('etag', formatRowVersionEtag(version));
  }

  private async answer(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    work: (tx: TenantTransaction, caller: RiskCaller) => Promise<RiskDetail>,
  ): Promise<RiskDetail> {
    const { caller, scope } = riskRequest(request, projectId);
    const detail = await this.database.withScope(scope, (tx) => work(tx, caller));
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }
}
