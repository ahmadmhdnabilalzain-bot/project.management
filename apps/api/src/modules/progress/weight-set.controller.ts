import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import {
  activateWeightSetRoute,
  type CreateWeightSet,
  createWeightSetRoute,
  createWeightSetSchema,
  getWeightSetRoute,
  listWeightNodesRoute,
  listWeightSetsRoute,
  normaliseWeightSetRoute,
  type ProgressListQuery,
  progressListQuerySchema,
  type ReplaceWeights,
  replaceWeightsRoute,
  replaceWeightsSchema,
  type WeightNodePage,
  type WeightSet,
  type WeightSetDetail,
  type WeightSetPage,
} from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { RequirePermission } from '../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { IdempotencyService } from '../../platform/idempotency/index.js';
import { nextLink } from '../../platform/http/next-link.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import { commandRequest, readerOf, send } from './plan-http.js';
import { runPlanCommand } from './plan.commands.js';
import { planResource } from './plan.resource.js';
import { WeightSetService } from './weight-set.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const listPipe = new ZodValidationPipe(progressListQuerySchema);

/**
 * HTTP transport of the weight sets: identify, parse, call, shape. `schedule:view` reads them:
 * the main contractor, the consultant and the client. A draft is the main contractor's working
 * paper until it is activated, so only a contractor sees one.
 */
@Controller()
export class WeightSetController {
  constructor(
    @Inject(WeightSetService) private readonly service: WeightSetService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  @Route(listWeightSetsRoute)
  @RequirePermission('schedule:view', planResource)
  async list(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Query(listPipe) query: ProgressListQuery,
  ): Promise<WeightSetPage> {
    const reader = readerOf(request);
    const { tenantId } = reader;
    const page = await this.scoped(tenantId, projectId, (tx) =>
      this.service.list(tx, reader, projectId, query),
    );
    link(reply, listWeightSetsRoute.path.replace('{projectId}', projectId), page.page);
    return page;
  }

  @Route(getWeightSetRoute)
  @RequirePermission('schedule:view', planResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('weightSetId', idPipe) id: string,
  ): Promise<WeightSetDetail> {
    const reader = readerOf(request);
    const set = await this.scoped(reader.tenantId, projectId, (tx) =>
      this.service.get(tx, reader, projectId, id),
    );
    reply.header('etag', formatRowVersionEtag(set.rowVersion));
    return set;
  }

  @Route(listWeightNodesRoute)
  @RequirePermission('schedule:view', planResource)
  async nodes(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('weightSetId', idPipe) id: string,
    @Query(listPipe) query: ProgressListQuery,
  ): Promise<WeightNodePage> {
    const reader = readerOf(request);
    const page = await this.scoped(reader.tenantId, projectId, (tx) =>
      this.service.nodes(tx, reader, projectId, id, query),
    );
    const path = listWeightNodesRoute.path
      .replace('{projectId}', projectId)
      .replace('{weightSetId}', id);
    link(reply, path, page.page);
    return page;
  }

  @Route(createWeightSetRoute)
  @RequirePermission('wbs:edit', planResource)
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createWeightSetSchema)) body: CreateWeightSet,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: createWeightSetRoute, params: {}, body, status: 201 },
      (tx) => this.service.create(tx, command.caller, projectId, body),
    );
    return send(reply, result);
  }

  @Route(replaceWeightsRoute)
  @RequirePermission('wbs:edit', planResource)
  async replace(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('weightSetId', idPipe) id: string,
    @Body(new ZodValidationPipe(replaceWeightsSchema)) body: ReplaceWeights,
  ): Promise<WeightSet> {
    const { caller, headers } = commandRequest(request, projectId);
    const expected = parseIfMatch(headers['if-match']);
    const set = await this.scoped(caller.tenantId, projectId, (tx) =>
      this.service.replace(tx, caller, projectId, id, body, expected),
    );
    reply.header('etag', formatRowVersionEtag(set.rowVersion));
    return set;
  }

  @Route(normaliseWeightSetRoute)
  @RequirePermission('wbs:edit', planResource)
  async normalise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('weightSetId', idPipe) id: string,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      {
        route: normaliseWeightSetRoute,
        params: { weightSetId: id },
        body: null,
        status: 200,
      },
      // Read inside the work: a replay returns the stored answer and re-checks no version.
      (tx) =>
        this.service.normalise(
          tx,
          command.caller,
          projectId,
          id,
          parseIfMatch(command.headers['if-match']),
        ),
    );
    return send(reply, result);
  }

  @Route(activateWeightSetRoute)
  @RequirePermission('wbs:edit', planResource)
  async activate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('weightSetId', idPipe) id: string,
  ): Promise<unknown> {
    const command = commandRequest(request, projectId);
    const result = await runPlanCommand(
      this.idempotency,
      command,
      { route: activateWeightSetRoute, params: { weightSetId: id }, body: null, status: 200 },
      (tx) =>
        this.service.activate(
          tx,
          command.caller,
          projectId,
          id,
          parseIfMatch(command.headers['if-match']),
        ),
    );
    return send(reply, result);
  }

  private scoped<T>(
    tenantId: string,
    projectId: string,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    return this.database.withScope({ tenantId, projectId }, work);
  }
}

function link(
  reply: FastifyReply,
  path: string,
  { limit, nextCursor }: { limit: number; nextCursor: string | null },
): void {
  if (nextCursor !== null) reply.header('link', nextLink(path, { limit, cursor: nextCursor }));
}
