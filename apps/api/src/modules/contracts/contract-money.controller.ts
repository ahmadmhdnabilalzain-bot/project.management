import { Body, Controller, Inject, Param, Req, Res } from '@nestjs/common';
import {
  type ContractAuthority,
  type ContractAuthorityList,
  contractAuthorityInputSchema,
  contractValueInputSchema,
  type ContractValueInput,
  type ContractValueView,
  getContractAuthorityRoute,
  getContractValueRoute,
  putContractAuthorityRoute,
  putContractValueRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { ContractMoneyService } from './contract-money.service.js';
import { atCommit } from './contract-errors.js';
import { contractRequest } from './contract.http.js';

const idPipe = new ZodValidationPipe(z.uuid());
/** Amounts are never cached on the way to the caller. */
const NO_STORE = 'no-store';

/**
 * The only routes whose bodies carry an amount. The permission depends on the caller's role on the
 * contract, so `ContractMoneyService` decides it.
 */
@Controller()
export class ContractMoneyController {
  constructor(
    @Inject(ContractMoneyService) private readonly money: ContractMoneyService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(getContractValueRoute)
  @AuthorisedInService()
  async value(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
  ): Promise<ContractValueView> {
    const { caller, scope } = contractRequest(request, projectId);
    const value = await this.database.withScope(scope, (tx) =>
      this.money.value(tx, caller, contractId),
    );
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(value.rowVersion));
    return value;
  }

  @Route(putContractValueRoute)
  @AuthorisedInService()
  async setValue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(contractValueInputSchema)) body: ContractValueInput,
  ): Promise<ContractValueView> {
    const { caller, scope } = contractRequest(request, projectId);
    const header = request.headers['if-match'];
    const ifMatch = header === undefined ? undefined : parseIfMatch(header);
    const value = await atCommit(() =>
      this.database.withScope(scope, (tx) =>
        this.money.setValue(tx, caller, contractId, body, ifMatch),
      ),
    );
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(value.rowVersion));
    return value;
  }

  @Route(getContractAuthorityRoute)
  @AuthorisedInService()
  async authority(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('participantId', idPipe) participantId: string,
  ): Promise<ContractAuthorityList> {
    const { caller, scope } = contractRequest(request, projectId);
    const { items, rowVersion } = await this.database.withScope(scope, (tx) =>
      this.money.authority(tx, caller, contractId, participantId),
    );
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(rowVersion));
    return { items };
  }

  @Route(putContractAuthorityRoute)
  @AuthorisedInService()
  async setAuthority(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('participantId', idPipe) participantId: string,
    @Body(new ZodValidationPipe(contractAuthorityInputSchema)) body: ContractAuthority,
  ): Promise<ContractAuthorityList> {
    const { caller, scope } = contractRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const { items, rowVersion } = await atCommit(() =>
      this.database.withScope(scope, (tx) =>
        this.money.setAuthority(tx, caller, contractId, participantId, body, ifMatch),
      ),
    );
    reply.header('cache-control', NO_STORE);
    reply.header('etag', formatRowVersionEtag(rowVersion));
    return { items };
  }
}
