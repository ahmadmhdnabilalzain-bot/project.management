import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type AppendContractDate,
  appendContractDateRoute,
  appendContractDateSchema,
  type ContractDatesView,
  getContractDatesRoute,
  getProjectContractDatesRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ContractDates } from './contract-dates.service.js';
import { ContractRegisterService } from './contract-register.service.js';
import { ContractCommands } from './contract.commands.js';
import { contractRequest, send } from './contract.http.js';

const idPipe = new ZodValidationPipe(z.uuid());

/** HTTP transport of the completion date: every participant reads it, the employer writes it. */
@Controller()
export class ContractDateController {
  constructor(
    @Inject(ContractDates) private readonly dates: ContractDates,
    @Inject(ContractRegisterService) private readonly register: ContractRegisterService,
    @Inject(ContractCommands) private readonly commands: ContractCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getProjectContractDatesRoute)
  @AuthorisedInService()
  async ofProject(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<ContractDatesView> {
    const { scope } = contractRequest(request, projectId);
    return this.database.withScope(scope, (tx) => this.dates.get(tx));
  }

  @Route(getContractDatesRoute)
  @AuthorisedInService()
  async ofContract(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<ContractDatesView> {
    const { scope } = contractRequest(request, projectId);
    // The version before the entries: a write in between is then refused, never overwritten.
    const { rowVersion, dates } = await this.database.withScope(scope, async (tx) => ({
      rowVersion: (await this.register.get(tx, contractId)).rowVersion,
      dates: await this.dates.get(tx, contractId),
    }));
    reply.header('etag', formatRowVersionEtag(rowVersion));
    return dates;
  }

  @Route(appendContractDateRoute)
  @AuthorisedInService()
  async append(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(appendContractDateSchema)) body: AppendContractDate,
  ): Promise<unknown> {
    const command = { ...contractRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.appendDate(command, contractId, body));
  }
}
