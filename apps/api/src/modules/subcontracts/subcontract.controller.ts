import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  addSubcontractTermsRoute,
  getSubcontractRoute,
  listSubcontractsRoute,
  raiseBackChargeRoute,
  raiseBackChargeSchema,
  type RaiseBackCharge,
  type SubcontractCreated,
  type SubcontractDetail,
  type SubcontractList,
  subcontractTermsSchema,
  type SubcontractTermsInput,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { BackChargeService } from './back-charge.service.js';
import { SubcontractCommands } from './subcontracts.commands.js';
import type { SubcontractCaller } from './subcontracts.decisions.js';
import { scoped, subcontractRequest } from './subcontracts.http.js';
import { SubcontractService } from './subcontracts.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on who employs the subcontract, so the service decides. */
@Controller()
export class SubcontractController {
  constructor(
    @Inject(SubcontractService) private readonly subcontracts: SubcontractService,
    @Inject(BackChargeService) private readonly charges: BackChargeService,
    @Inject(SubcontractCommands) private readonly commands: SubcontractCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listSubcontractsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<SubcontractList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.subcontracts.list(tx, caller));
  }

  @Route(getSubcontractRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<SubcontractDetail> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.subcontracts.get(tx, caller, contractId));
  }

  @Route(addSubcontractTermsRoute)
  @AuthorisedInService()
  addTerms(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(subcontractTermsSchema)) body: SubcontractTermsInput,
  ): Promise<unknown> {
    return this.create({
      request,
      reply,
      projectId,
      contractId,
      body,
      permission: 'subcontract:edit',
      routeTemplate: addSubcontractTermsRoute.path,
      create: (tx, caller) => this.subcontracts.addTerms(tx, caller, contractId, body),
    });
  }

  @Route(raiseBackChargeRoute)
  @AuthorisedInService()
  raise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(raiseBackChargeSchema)) body: RaiseBackCharge,
  ): Promise<unknown> {
    return this.create({
      request,
      reply,
      projectId,
      contractId,
      body,
      permission: 'back_charge:create',
      routeTemplate: raiseBackChargeRoute.path,
      create: (tx, caller) => this.charges.raise(tx, caller, contractId, body),
    });
  }

  private async create(input: {
    readonly request: FastifyRequest;
    readonly reply: FastifyReply;
    readonly projectId: string;
    readonly contractId: string;
    readonly body: Readonly<Record<string, unknown>>;
    readonly permission: Permission;
    readonly routeTemplate: string;
    readonly create: (
      tx: TenantTransaction,
      caller: SubcontractCaller,
    ) => Promise<SubcontractCreated>;
  }): Promise<unknown> {
    const { request, reply, projectId, contractId, body, permission, routeTemplate } = input;
    const { caller, scope } = subcontractRequest(request, projectId);
    const { response, replayed } = await this.commands.create(
      { caller, scope, headers: request.headers },
      { permission, routeTemplate, contractId, body, create: (tx) => input.create(tx, caller) },
    );
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }
}
