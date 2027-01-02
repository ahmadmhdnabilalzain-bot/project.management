import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createSubcontractVariationRoute,
  createSubcontractVariationSchema,
  type CreateSubcontractVariation,
  editSubcontractVariationRoute,
  editSubcontractVariationSchema,
  type EditSubcontractVariation,
  getSubcontractVariationRoute,
  listSubcontractVariationsRoute,
  recallSubcontractVariationRoute,
  submitSubcontractVariationRoute,
  type SubcontractVariation,
  type SubcontractVariationDetail,
  type SubcontractVariationList,
  subcontractVariationListQuerySchema,
  type SubcontractVariationListQuery,
  withdrawSubcontractVariationRoute,
} from '@pm/contracts';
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
import {
  VariationCommands,
  type VariationCommand,
  type VariationRoute,
} from '../variation.commands.js';
import { send, variationRequest } from '../variation.http.js';
import { SubcontractVariationService } from './subcontract.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const idOnly = z.object({ id: z.uuid() });
const CURSOR = instantList('subcontract-variations', 'createdAt asc,id asc');
/** The record holds the price of a change between two companies: nothing between them keeps it. */
const NO_STORE = 'no-store';

/** Each permission depends on the company's place on the subcontract, so the service decides. */
@Controller()
export class SubcontractVariationController {
  constructor(
    @Inject(SubcontractVariationService)
    private readonly records: SubcontractVariationService,
    @Inject(VariationCommands) private readonly commands: VariationCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listSubcontractVariationsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Query(new ZodValidationPipe(subcontractVariationListQuerySchema))
    query: SubcontractVariationListQuery,
  ): Promise<SubcontractVariationList> {
    const { caller, scope } = variationRequest(request, projectId);
    const bound = listScope(scope.tenantId, { projectId, contractId });
    const after =
      query.cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, query.cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.records.list(tx, caller, contractId, after, query.limit),
    );
    reply.header('cache-control', NO_STORE);
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getSubcontractVariationRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('subcontractVariationId', idPipe) id: string,
  ): Promise<SubcontractVariationDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const record = await this.database.withScope(scope, (tx) =>
      this.records.get(tx, caller, contractId, id),
    );
    return versioned(reply, record);
  }

  @Route(createSubcontractVariationRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Body(new ZodValidationPipe(createSubcontractVariationSchema))
    body: CreateSubcontractVariation,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: createSubcontractVariationRoute.path,
      params: { contractId },
      body,
      status: 201,
      permission: 'variation:create',
    } as const;
    return this.command(
      reply,
      { caller, scope, headers: request.headers },
      route,
      contractId,
      (tx) => this.records.create(tx, caller, contractId, body),
    );
  }

  @Route(editSubcontractVariationRoute)
  @AuthorisedInService()
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('subcontractVariationId', idPipe) id: string,
    @Body(new ZodValidationPipe(editSubcontractVariationSchema)) body: EditSubcontractVariation,
  ): Promise<SubcontractVariation> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const record = await this.database.withScope(scope, (tx) =>
      this.records.edit(tx, caller, contractId, id, body, ifMatch),
    );
    return versioned(reply, record);
  }

  @Route(withdrawSubcontractVariationRoute)
  @AuthorisedInService()
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('subcontractVariationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: withdrawSubcontractVariationRoute.path,
      params: { contractId, subcontractVariationId: id },
      status: 200,
      permission: 'variation:edit',
    } as const;
    return this.command(
      reply,
      { caller, scope, headers: request.headers },
      route,
      contractId,
      (tx) =>
        this.records.withdraw(
          tx,
          caller,
          contractId,
          id,
          parseIfMatch(request.headers['if-match']),
        ),
    );
  }

  @Route(submitSubcontractVariationRoute)
  @AuthorisedInService()
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('subcontractVariationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: submitSubcontractVariationRoute.path,
      params: { contractId, subcontractVariationId: id },
      status: 200,
      permission: 'variation:submit',
    } as const;
    return this.command(
      reply,
      { caller, scope, headers: request.headers },
      route,
      contractId,
      (tx) =>
        this.records.submit(tx, caller, contractId, id, parseIfMatch(request.headers['if-match'])),
    );
  }

  @Route(recallSubcontractVariationRoute)
  @AuthorisedInService()
  async recall(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('contractId', idPipe) contractId: string,
    @Param('subcontractVariationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: recallSubcontractVariationRoute.path,
      params: { contractId, subcontractVariationId: id },
      status: 200,
      permission: 'variation:submit',
    } as const;
    return this.command(
      reply,
      { caller, scope, headers: request.headers },
      route,
      contractId,
      (tx) =>
        this.records.recall(tx, caller, contractId, id, parseIfMatch(request.headers['if-match'])),
    );
  }

  /**
   * The record is private to two companies, so the answer a key keeps names it and holds none of
   * its words. The first answer and a replay both read it again, by who may read it now.
   */
  private async command(
    reply: FastifyReply,
    command: VariationCommand,
    route: VariationRoute,
    contractId: string,
    work: (tx: TenantTransaction) => Promise<SubcontractVariation>,
  ): Promise<unknown> {
    const { response, replayed } = await this.commands.run(command, route, async (tx) => {
      const { id, rowVersion } = await work(tx);
      return { id, rowVersion };
    });
    const { id } = idOnly.parse(response.body);
    const record = await this.database.withScope(command.scope, (tx) =>
      this.records.get(tx, command.caller, contractId, id),
    );
    reply.header('cache-control', NO_STORE);
    return send(reply, { response: { ...response, body: record }, replayed });
  }
}

function versioned<Record extends SubcontractVariation>(
  reply: FastifyReply,
  record: Record,
): Record {
  reply.header('cache-control', NO_STORE);
  reply.header('etag', formatRowVersionEtag(record.rowVersion));
  return record;
}
