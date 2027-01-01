import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createEotClaimRoute,
  createEotClaimSchema,
  type CreateEotClaim,
  determineEotClaimRoute,
  determineEotClaimSchema,
  type DetermineEotClaim,
  editEotClaimRoute,
  editEotClaimSchema,
  type EditEotClaim,
  type EotClaimDetail,
  type EotClaimList,
  eotClaimListQuerySchema,
  type EotClaimListQuery,
  getEotClaimRoute,
  linkEotVariationRoute,
  linkEotVariationSchema,
  type LinkEotVariation,
  listEotClaimsRoute,
  submitEotClaimRoute,
  withdrawEotClaimRoute,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import type { ContractCaller } from '../../contracts/index.js';
import { VariationCommands } from '../variation.commands.js';
import { send, variationRequest } from '../variation.http.js';
import { EotReads } from './eot.reads.js';
import { EotService } from './eot.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('eot_claims', 'createdAt asc,id asc');

interface Command {
  readonly template: string;
  readonly claimId?: string;
  readonly body?: unknown;
  readonly status: number;
  readonly permission: Permission;
}

/** Each permission depends on the company's place on the contract, so the services decide. */
@Controller()
export class EotController {
  constructor(
    @Inject(EotService) private readonly claims: EotService,
    @Inject(EotReads) private readonly reads: EotReads,
    @Inject(VariationCommands) private readonly commands: VariationCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listEotClaimsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(eotClaimListQuerySchema)) query: EotClaimListQuery,
  ): Promise<EotClaimList> {
    const { caller, scope } = variationRequest(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, filter, after, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getEotClaimRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
  ): Promise<EotClaimDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const detail = await this.database.withScope(scope, (tx) => this.claims.get(tx, caller, id));
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createEotClaimRoute)
  @AuthorisedInService()
  create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createEotClaimSchema)) body: CreateEotClaim,
  ): Promise<unknown> {
    const route = {
      template: createEotClaimRoute.path,
      body,
      status: 201,
      permission: 'eot_claim:create',
    } as const;
    return this.command(request, reply, projectId, route, (tx, caller) =>
      this.claims.create(tx, caller, body),
    );
  }

  @Route(editEotClaimRoute)
  @AuthorisedInService()
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
    @Body(new ZodValidationPipe(editEotClaimSchema)) body: EditEotClaim,
  ): Promise<EotClaimDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, (tx) =>
      this.claims.edit(tx, caller, id, body, ifMatch),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(linkEotVariationRoute)
  @AuthorisedInService()
  link(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
    @Body(new ZodValidationPipe(linkEotVariationSchema)) body: LinkEotVariation,
  ): Promise<unknown> {
    const route = {
      template: linkEotVariationRoute.path,
      claimId: id,
      body,
      status: 200,
      permission: 'eot_claim:edit',
    } as const;
    return this.command(request, reply, projectId, route, (tx, caller) =>
      this.claims.linkVariation(tx, caller, id, body, parseIfMatch(request.headers['if-match'])),
    );
  }

  @Route(submitEotClaimRoute)
  @AuthorisedInService()
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
  ): Promise<unknown> {
    const route = {
      template: submitEotClaimRoute.path,
      claimId: id,
      status: 200,
      permission: 'eot_claim:submit',
    } as const;
    return this.command(request, reply, projectId, route, (tx, caller) =>
      this.claims.submit(tx, caller, id, parseIfMatch(request.headers['if-match'])),
    );
  }

  @Route(withdrawEotClaimRoute)
  @AuthorisedInService()
  withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
  ): Promise<unknown> {
    const route = {
      template: withdrawEotClaimRoute.path,
      claimId: id,
      status: 200,
      permission: 'eot_claim:edit',
    } as const;
    return this.command(request, reply, projectId, route, (tx, caller) =>
      this.claims.withdraw(tx, caller, id, parseIfMatch(request.headers['if-match'])),
    );
  }

  @Route(determineEotClaimRoute)
  @AuthorisedInService()
  async determine(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('eotClaimId', idPipe) id: string,
    @Body(new ZodValidationPipe(determineEotClaimSchema)) body: DetermineEotClaim,
  ): Promise<EotClaimDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, (tx) =>
      this.claims.determine(tx, caller, id, body, ifMatch),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  /** At most once per key. `If-Match` is read inside: a replay carries the version before. */
  private async command(
    request: FastifyRequest,
    reply: FastifyReply,
    projectId: string,
    { template, claimId, body, status, permission }: Command,
    work: (tx: TenantTransaction, caller: ContractCaller) => Promise<EotClaimDetail>,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template,
      params: claimId === undefined ? {} : { eotClaimId: claimId },
      body,
      status,
      permission,
    };
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        work(tx, caller),
      ),
    );
  }
}
