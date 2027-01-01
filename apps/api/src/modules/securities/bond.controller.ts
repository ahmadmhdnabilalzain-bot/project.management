import { Body, Controller, HttpCode, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type BondDetail,
  type BondList,
  type BondValue,
  bondValueInputSchema,
  type BondValueInput,
  createBondRoute,
  createBondSchema,
  type CreateBond,
  endBondRoute,
  endSecuritySchema,
  type EndSecurity,
  extendBondRoute,
  extendSecuritySchema,
  type ExtendSecurity,
  getBondRoute,
  getBondValueRoute,
  listBondsRoute,
  putBondValueRoute,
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
import { BondService } from './securities.services.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class BondController {
  constructor(
    @Inject(BondService) private readonly records: BondService,
    @Inject(SecurityCommands) private readonly commands: SecurityCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listBondsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<BondList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.records.list(tx, caller));
  }

  @Route(createBondRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createBondSchema)) body: CreateBond,
  ): Promise<unknown> {
    const { caller, scope } = securityRequest(request, projectId);
    const { response, replayed } = await this.commands.create(
      { caller, scope, headers: request.headers },
      {
        permission: 'bond:create',
        routeTemplate: createBondRoute.path,
        body,
        create: (tx) => this.records.create(tx, caller, body),
      },
    );
    reply.status(response.status);
    reply.headers(response.headers);
    if (replayed) reply.header('idempotent-replayed', 'true');
    return response.body;
  }

  @Route(getBondRoute)
  @AuthorisedInService()
  get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('bondId', idPipe) id: string,
  ): Promise<BondDetail> {
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.get(tx, caller, id));
  }

  @Route(extendBondRoute)
  @HttpCode(200)
  @AuthorisedInService()
  extend(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('bondId', idPipe) id: string,
    @Body(new ZodValidationPipe(extendSecuritySchema)) body: ExtendSecurity,
  ): Promise<BondDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.extend(tx, caller, id, body, version));
  }

  @Route(endBondRoute)
  @HttpCode(200)
  @AuthorisedInService()
  end(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('bondId', idPipe) id: string,
    @Body(new ZodValidationPipe(endSecuritySchema)) body: EndSecurity,
  ): Promise<BondDetail> {
    const version = parseIfMatch(request.headers['if-match']);
    const exchange = { database: this.database, request, reply, projectId };
    return answer(exchange, (tx, caller) => this.records.end(tx, caller, id, body, version));
  }

  @Route(getBondValueRoute)
  @AuthorisedInService()
  value(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('bondId', idPipe) id: string,
  ): Promise<BondValue> {
    const exchange = { database: this.database, request, reply, projectId };
    return answerValue(exchange, (tx, caller) => this.records.readValue(tx, caller, id));
  }

  @Route(putBondValueRoute)
  @AuthorisedInService()
  setValue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('bondId', idPipe) id: string,
    @Body(new ZodValidationPipe(bondValueInputSchema)) body: BondValueInput,
  ): Promise<void> {
    const exchange = { database: this.database, request, reply, projectId };
    return stored(exchange, (tx, caller, ifMatch) =>
      this.records.writeValue(tx, caller, id, body, ifMatch),
    );
  }
}
