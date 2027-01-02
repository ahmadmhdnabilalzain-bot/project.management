import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createPolicyRoute,
  createPolicySchema,
  type CreatePolicy,
  endPolicyRoute,
  endSecuritySchema,
  type EndSecurity,
  extendPolicyRoute,
  extendSecuritySchema,
  type ExtendSecurity,
  getPolicyRoute,
  getPolicyValueRoute,
  listPoliciesRoute,
  type PolicyDetail,
  type PolicyList,
  type PolicyValue,
  policyValueInputSchema,
  type PolicyValueInput,
  putPolicyValueRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { SecurityCommands } from './securities.commands.js';
import { answer, answerValue, scoped, securityRequest, stored } from './securities.http.js';
import { PolicyService } from './securities.services.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class PolicyController {
  constructor(
    @Inject(PolicyService) private readonly records: PolicyService,
    @Inject(SecurityCommands) private readonly commands: SecurityCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listPoliciesRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<PolicyList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.records.list(tx, caller));
  }

  @Route(createPolicyRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createPolicySchema)) body: CreatePolicy,
  ): Promise<unknown> {
    const { caller, scope } = securityRequest(request, projectId);
    const { response, replayed } = await this.commands.create(
      { caller, scope, headers: request.headers },
      {
        permission: 'insurance_policy:create',
        routeTemplate: createPolicyRoute.path,
        body,
        create: (tx) => this.records.create(tx, caller, body),
      },
    );
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }

  @Route(getPolicyRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('policyId', idPipe) id: string,
  ): Promise<PolicyDetail> {
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.get(tx, caller, id));
  }

  @Route(extendPolicyRoute)
  @HttpCode(200)
  @AuthorisedInService()
  extend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('policyId', idPipe) id: string,
    @Body(new ZodValidationPipe(extendSecuritySchema)) body: ExtendSecurity,
  ): Promise<PolicyDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.extend(tx, caller, id, body, version));
  }

  @Route(endPolicyRoute)
  @HttpCode(200)
  @AuthorisedInService()
  end(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('policyId', idPipe) id: string,
    @Body(new ZodValidationPipe(endSecuritySchema)) body: EndSecurity,
  ): Promise<PolicyDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.end(tx, caller, id, body, version));
  }

  @Route(getPolicyValueRoute)
  @AuthorisedInService()
  value(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('policyId', idPipe) id: string,
  ): Promise<PolicyValue> {
    const exchange = { database: this.database, request, reply, projectId };
    return answerValue(exchange, (tx, caller) => this.records.readValue(tx, caller, id));
  }

  @Route(putPolicyValueRoute)
  @AuthorisedInService()
  setValue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('policyId', idPipe) id: string,
    @Body(new ZodValidationPipe(policyValueInputSchema)) body: PolicyValueInput,
  ): Promise<void> {
    const exchange = { database: this.database, request, reply, projectId };
    return stored(exchange, (tx, caller, ifMatch) =>
      this.records.writeValue(tx, caller, id, body, ifMatch),
    );
  }
}
