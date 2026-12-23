import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  addContractPartyRoute,
  type Contract,
  type ContractList,
  contractListItemSchema,
  type ContractListQuery,
  contractListQuerySchema,
  type ContractParty,
  type ContractPartyChoice,
  contractPartyChoiceSchema,
  contractPartySchema,
  type ContractPartyView,
  contractSchema,
  createContractRoute,
  createContractSchema,
  type CreateContract,
  getContractRoute,
  listContractPartiesRoute,
  listContractPartyChoicesRoute,
  listContractsRoute,
  removeContractPartyRoute,
  type UpdateContract,
  updateContractRoute,
  updateContractSchema,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ContractRegisterService } from './contract-register.service.js';
import { ContractCommands } from './contract.commands.js';
import { atCommit } from './contract-errors.js';
import { contractRequest, send } from './contract.http.js';

const idPipe = new ZodValidationPipe(z.uuid());

const encodeCursor = (reference: string): string => Buffer.from(reference).toString('base64url');

function decodeCursor(cursor: string): string {
  const reference = Buffer.from(cursor, 'base64url').toString('utf8');
  // A cursor is opaque: only one this list could have issued is read.
  if (reference === '' || reference.includes('\u0000') || encodeCursor(reference) !== cursor) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return reference;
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
      items: page.items.map((item) => contractListItemSchema.parse(item)),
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
  ): Promise<{ items: ContractPartyView[] }> {
    const { scope } = contractRequest(request, projectId);
    const items = await this.database.withScope(scope, (tx) =>
      this.register.parties(tx, contractId),
    );
    return { items };
  }

  @Route(listContractPartyChoicesRoute)
  @AuthorisedInService()
  async partyChoices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<{ items: ContractPartyChoice[] }> {
    const { caller, scope } = contractRequest(request, projectId);
    const items = await this.database.withScope(scope, (tx) =>
      this.register.partyChoices(tx, caller),
    );
    return { items: items.map((item) => contractPartyChoiceSchema.parse(item)) };
  }

  @Route(createContractRoute)
  @AuthorisedInService()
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
  @AuthorisedInService()
  async update(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(updateContractSchema)) body: UpdateContract,
  ): Promise<Contract> {
    const { caller, scope } = contractRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const header = await atCommit(() =>
      this.database.withScope(scope, (tx) =>
        this.register.update(tx, caller, contractId, body, ifMatch),
      ),
    );
    reply.header('etag', formatRowVersionEtag(header.rowVersion));
    return contractSchema.parse(header);
  }

  @Route(addContractPartyRoute)
  @AuthorisedInService()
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
  @AuthorisedInService()
  async removeParty(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('participantId', idPipe) participantId: string,
    @Param('role', new ZodValidationPipe(contractPartySchema.shape.role))
    role: ContractParty['role'],
  ): Promise<ContractParty> {
    const { caller, scope } = contractRequest(request, projectId);
    const party = { participantId, role };
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const rowVersion = await atCommit(() =>
      this.database.withScope(scope, (tx) =>
        this.register.removeParty(tx, caller, contractId, party, ifMatch),
      ),
    );
    reply.header('etag', formatRowVersionEtag(rowVersion));
    return party;
  }
}
