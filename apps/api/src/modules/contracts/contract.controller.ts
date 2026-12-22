import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  addContractPartyRoute,
  type Contract,
  type ContractList,
  type ContractListQuery,
  contractListQuerySchema,
  type ContractParty,
  contractPartySchema,
  contractSchema,
  createContractRoute,
  createContractSchema,
  type CreateContract,
  getContractRoute,
  listContractPartiesRoute,
  listContractsRoute,
  removeContractPartyRoute,
  type UpdateContract,
  updateContractRoute,
  updateContractSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService, RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ContractRegisterService } from './contract-register.service.js';
import { ContractCommands, type ContractCommandResult } from './contract.commands.js';
import { contractRequest } from './contract.http.js';
import { registerResource } from './contract.resource.js';

const idPipe = new ZodValidationPipe(z.uuid());

const encodeCursor = (reference: string): string => Buffer.from(reference).toString('base64url');

function decodeCursor(cursor: string): string {
  const reference = Buffer.from(cursor, 'base64url').toString('utf8');
  // A cursor is opaque: only one this list could have issued is read.
  if (reference === '' || encodeCursor(reference) !== cursor) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return reference;
}

function send(reply: FastifyReply, { response, replayed }: ContractCommandResult): unknown {
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}

/** HTTP transport of the register: headers and parties. No amount travels here. */
@Controller()
export class ContractController {
  constructor(
    @Inject(ContractRegisterService) private readonly register: ContractRegisterService,
    @Inject(ContractCommands) private readonly commands: ContractCommands,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listContractsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(contractListQuerySchema)) query: ContractListQuery,
  ): Promise<ContractList> {
    const { scope } = contractRequest(request, projectId);
    const { cursor, ...filter } = query;
    const afterReference = cursor === undefined ? undefined : decodeCursor(cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.register.list(tx, { ...filter, ...(afterReference ? { afterReference } : {}) }),
    );
    return {
      items: page.items.map((item) => contractSchema.parse(item)),
      nextCursor: page.next === null ? null : encodeCursor(page.next),
    };
  }

  @Route(getContractRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<Contract> {
    const { scope } = contractRequest(request, projectId);
    const header = await this.database.withScope(scope, (tx) => this.register.get(tx, contractId));
    reply.header('etag', formatRowVersionEtag(header.rowVersion));
    return contractSchema.parse(header);
  }

  @Route(listContractPartiesRoute)
  @AuthorisedInService()
  async parties(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<{ items: ContractParty[] }> {
    const { scope } = contractRequest(request, projectId);
    const items = await this.database.withScope(scope, (tx) =>
      this.register.parties(tx, contractId),
    );
    return { items };
  }

  @Route(createContractRoute)
  @RequirePermission('contract:create', registerResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createContractSchema)) body: CreateContract,
  ): Promise<unknown> {
    const command = { ...contractRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.create(command, body));
  }

  @Route(updateContractRoute)
  @RequirePermission('contract:edit', registerResource)
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(updateContractSchema)) body: UpdateContract,
  ): Promise<Contract> {
    const { caller, scope } = contractRequest(request, projectId);
    const header = await this.database.withScope(scope, (tx) =>
      this.register.update(tx, caller, contractId, body, () =>
        parseIfMatch(request.headers['if-match']),
      ),
    );
    reply.header('etag', formatRowVersionEtag(header.rowVersion));
    return contractSchema.parse(header);
  }

  @Route(addContractPartyRoute)
  @RequirePermission('contract:edit', registerResource)
  async addParty(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(contractPartySchema)) body: ContractParty,
  ): Promise<unknown> {
    const command = { ...contractRequest(request, projectId), headers: request.headers };
    return send(reply, await this.commands.addParty(command, contractId, body));
  }

  @Route(removeContractPartyRoute)
  @RequirePermission('contract:edit', registerResource)
  async removeParty(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('participantId', idPipe) participantId: string,
    @Param('role', new ZodValidationPipe(contractPartySchema.shape.role))
    role: ContractParty['role'],
  ): Promise<ContractParty> {
    const { caller, scope } = contractRequest(request, projectId);
    await this.database.withScope(scope, (tx) =>
      this.register.removeParty(tx, caller, contractId, { participantId, role }),
    );
    return { participantId, role };
  }
}
