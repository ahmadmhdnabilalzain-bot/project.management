import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  createContractMoneyTermRoute,
  createContractTermRoute,
  createMoneyTermSchema,
  type CreateMoneyTerm,
  createTermSchema,
  type CreateTerm,
  listContractMoneyTermsRoute,
  listContractTermsRoute,
  type MoneyTermList,
  type TermList,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { TermsCommands } from './commercial-terms.commands.js';
import { created, NO_STORE, scoped } from './commercial-terms.http.js';
import { TermsService } from './terms.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class TermsController {
  constructor(
    @Inject(TermsService) private readonly terms: TermsService,
    @Inject(TermsCommands) private readonly commands: TermsCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listContractTermsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<TermList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.terms.list(tx, caller, contractId));
  }

  @Route(createContractTermRoute)
  @AuthorisedInService()
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(createTermSchema)) body: CreateTerm,
  ): Promise<unknown> {
    return created(
      this.commands,
      { request, reply, projectId },
      {
        permission: 'contract:edit',
        routeTemplate: createContractTermRoute.path,
        pathParams: { projectId, contractId },
        body,
        create: (tx, caller) => this.terms.create(tx, caller, contractId, body),
      },
    );
  }

  @Route(listContractMoneyTermsRoute)
  @AuthorisedInService()
  async listMoney(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<MoneyTermList> {
    const exchange = { database: this.database, request, reply, projectId };
    const terms = await scoped(exchange, (tx, caller) =>
      this.terms.listMoney(tx, caller, contractId),
    );
    reply.header('cache-control', NO_STORE);
    return terms;
  }

  @Route(createContractMoneyTermRoute)
  @AuthorisedInService()
  createMoney(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(createMoneyTermSchema)) body: CreateMoneyTerm,
  ): Promise<unknown> {
    return created(
      this.commands,
      { request, reply, projectId },
      {
        permission: 'contract:edit',
        routeTemplate: createContractMoneyTermRoute.path,
        pathParams: { projectId, contractId },
        body,
        create: async (tx, caller) => {
          await this.terms.createMoney(tx, caller, contractId, body);
          return undefined;
        },
      },
    );
  }
}
