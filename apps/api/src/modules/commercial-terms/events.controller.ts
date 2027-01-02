import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ContractEventList,
  createContractEventRoute,
  createContractEventSchema,
  type CreateContractEvent,
  listContractEventsRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { TermsCommands } from './commercial-terms.commands.js';
import { created, scoped } from './commercial-terms.http.js';
import { ContractEventsService } from './events.service.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** Each answer also depends on the contract, so the service decides. */
@Controller()
export class ContractEventsController {
  constructor(
    @Inject(ContractEventsService) private readonly events: ContractEventsService,
    @Inject(TermsCommands) private readonly commands: TermsCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listContractEventsRoute)
  @AuthorisedInService()
  list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<ContractEventList> {
    const exchange = { database: this.database, request, reply, projectId };
    return scoped(exchange, (tx, caller) => this.events.list(tx, caller, contractId));
  }

  @Route(createContractEventRoute)
  @AuthorisedInService()
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(createContractEventSchema)) body: CreateContractEvent,
  ): Promise<unknown> {
    return created(
      this.commands,
      { request, reply, projectId },
      {
        permission: 'contract_event:create',
        routeTemplate: createContractEventRoute.path,
        pathParams: { projectId, contractId },
        body,
        create: (tx, caller) => this.events.create(tx, caller, contractId, body),
      },
    );
  }
}
