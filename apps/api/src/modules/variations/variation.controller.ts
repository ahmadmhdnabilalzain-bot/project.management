import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  createVariationRoute,
  createVariationSchema,
  type CreateVariation,
  editVariationRoute,
  editVariationSchema,
  type EditVariation,
  getVariationRoute,
  listVariationsRoute,
  recallVariationRoute,
  serveEarlyWarningRoute,
  serveEarlyWarningSchema,
  type ServeEarlyWarning,
  submitVariationRoute,
  type VariationDetail,
  type VariationList,
  variationListQuerySchema,
  type VariationListQuery,
  withdrawVariationRoute,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { AuthorisedInService } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { VariationCommands } from './variation.commands.js';
import { send, variationRequest } from './variation.http.js';
import { VariationReads } from './variation.reads.js';
import { VariationService } from './variation.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('variations', 'createdAt asc,id asc');

/** Each permission depends on the company's place on the contract, so the services decide. */
@Controller()
export class VariationController {
  constructor(
    @Inject(VariationService) private readonly variations: VariationService,
    @Inject(VariationReads) private readonly reads: VariationReads,
    @Inject(VariationCommands) private readonly commands: VariationCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listVariationsRoute)
  @AuthorisedInService()
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(variationListQuerySchema)) query: VariationListQuery,
  ): Promise<VariationList> {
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

  @Route(getVariationRoute)
  @AuthorisedInService()
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
  ): Promise<VariationDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.variations.get(tx, caller, id),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createVariationRoute)
  @AuthorisedInService()
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createVariationSchema)) body: CreateVariation,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const route = {
      template: createVariationRoute.path,
      params: {},
      body,
      status: 201,
      permission: 'variation:create',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.variations.create(tx, caller, body),
      ),
    );
  }

  @Route(editVariationRoute)
  @AuthorisedInService()
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
    @Body(new ZodValidationPipe(editVariationSchema)) body: EditVariation,
  ): Promise<VariationDetail> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, (tx) =>
      this.variations.edit(tx, caller, id, body, ifMatch),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(serveEarlyWarningRoute)
  @AuthorisedInService()
  async serveEarlyWarning(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
    @Body(new ZodValidationPipe(serveEarlyWarningSchema)) body: ServeEarlyWarning,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const route = {
      template: serveEarlyWarningRoute.path,
      params: { variationId: id },
      body,
      status: 200,
      permission: 'variation:edit',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.variations.serveEarlyWarning(tx, caller, id, body, ifMatch()),
      ),
    );
  }

  @Route(submitVariationRoute)
  @AuthorisedInService()
  async submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const route = {
      template: submitVariationRoute.path,
      params: { variationId: id },
      status: 200,
      permission: 'variation:submit',
    } as const;
    return send(
      reply,
      // Read inside: a replay carries the version the row had before the step.
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.variations.submit(tx, caller, id, ifMatch()),
      ),
    );
  }

  @Route(recallVariationRoute)
  @AuthorisedInService()
  async recall(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const route = {
      template: recallVariationRoute.path,
      params: { variationId: id },
      status: 200,
      permission: 'variation:submit',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.variations.recall(tx, caller, id, ifMatch()),
      ),
    );
  }

  @Route(withdrawVariationRoute)
  @AuthorisedInService()
  async withdraw(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('variationId', idPipe) id: string,
  ): Promise<unknown> {
    const { caller, scope } = variationRequest(request, projectId);
    const ifMatch = (): number => parseIfMatch(request.headers['if-match']);
    const route = {
      template: withdrawVariationRoute.path,
      params: { variationId: id },
      status: 200,
      permission: 'variation:edit',
    } as const;
    return send(
      reply,
      await this.commands.run({ caller, scope, headers: request.headers }, route, (tx) =>
        this.variations.withdraw(tx, caller, id, ifMatch()),
      ),
    );
  }
}
