import {
  assignSnagRequestSchema,
  assignSnagRoute,
  type AssignSnagRequest,
  createSnagListRequestSchema,
  createSnagListRoute,
  type CreateSnagListRequest,
  createSnagRequestSchema,
  createSnagRoute,
  type CreateSnagRequest,
  editSnagRequestSchema,
  editSnagRoute,
  type EditSnagRequest,
  getSnagRoute,
  listSnagListsRoute,
  listSnagsQuerySchema,
  listSnagsRoute,
  type ListSnagsQuery,
  snagBurndownRoute,
  snagChoicesRoute,
  type SnagChoices,
  type SnagBurndown,
  type SnagDetail,
  type SnagListRecord,
  type SnagLists,
  type SnagPage,
  waiveSnagRequestSchema,
  waiveSnagRoute,
  type WaiveSnagRequest,
} from '@pm/contracts';
import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { type Clock, systemClock } from '../../../platform/events/clock.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import type { Caller } from '../inspections/inspection.read.js';
import { inspectionRoute as onProject } from '../inspections/inspection.resource.js';
import { type Answered, RecordCommands } from '../record.commands.js';
import { SnagChoiceReads } from './snag.choices.js';
import { snagForbidden } from './snag.errors.js';
import { SnagReads } from './snag.read.js';
import { SnagService } from './snag.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('snags', 'createdAt desc,id desc');

/** The idempotent writes of snags, under their own token. */
export class SnagCommands extends RecordCommands<SnagDetail> {}
/** The same for the rounds of snagging. */
export class SnagListCommands extends RecordCommands<
  SnagListRecord & { readonly rowVersion?: never }
> {}

function callerOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined || scope === undefined) throw snagForbidden();
  const caller: Caller = { principal, projectId };
  return { caller, scope };
}

const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};

function answer<Body>(reply: FastifyReply, result: Answered<Body>): Body {
  reply.status(result.status);
  void reply.headers(result.headers);
  return result.body;
}

/** Identify the caller, open the scope, call the service. */
@Controller()
export class SnagController {
  private readonly clock: Clock = systemClock;

  constructor(
    @Inject(SnagService) private readonly snags: SnagService,
    @Inject(SnagReads) private readonly reads: SnagReads,
    @Inject(SnagChoiceReads) private readonly offers: SnagChoiceReads,
    @Inject(SnagCommands) private readonly commands: SnagCommands,
    @Inject(SnagListCommands) private readonly listCommands: SnagListCommands,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(snagChoicesRoute)
  @RequirePermission('snag:view', onProject('snag:view'))
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<SnagChoices> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.offers.choices(tx, caller));
  }

  @Route(listSnagListsRoute)
  @RequirePermission('snag:view', onProject('snag:view'))
  lists(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<SnagLists> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.reads.lists(tx, caller));
  }

  @Route(createSnagListRoute)
  @RequirePermission('snag:create', onProject('snag:create'))
  async createList(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createSnagListRequestSchema)) body: CreateSnagListRequest,
  ): Promise<SnagListRecord> {
    const { caller, scope } = callerOf(request, projectId);
    return answer(
      reply,
      await this.listCommands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: createSnagListRoute.path, params: {} },
        body,
        status: 201,
        authorise: () => {
          this.snags.assertMayLog(caller);
          return Promise.resolve();
        },
        work: (tx) => this.snags.createList(tx, caller, body),
      }),
    );
  }

  @Route(snagBurndownRoute)
  @RequirePermission('snag:view', onProject('snag:view'))
  burndown(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('snagListId', idPipe) snagListId: string,
  ): Promise<SnagBurndown> {
    const { caller, scope } = callerOf(request, projectId);
    return this.database.withScope(scope, (tx) =>
      this.reads.burndown(tx, caller, snagListId, this.clock.now()),
    );
  }

  @Route(listSnagsRoute)
  @RequirePermission('snag:view', onProject('snag:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listSnagsQuerySchema)) query: ListSnagsQuery,
  ): Promise<SnagPage> {
    const { caller, scope } = callerOf(request, projectId);
    const { limit, cursor, ...filter } = query;
    const bound = listScope(scope.tenantId, { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.reads.list(tx, caller, { ...filter, after }, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  @Route(getSnagRoute)
  @RequirePermission('snag:view', onProject('snag:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('snagId', idPipe) snagId: string,
  ): Promise<SnagDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, snagId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createSnagRoute)
  @RequirePermission('snag:create', onProject('snag:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(createSnagRequestSchema)) body: CreateSnagRequest,
  ): Promise<SnagDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: createSnagRoute.path, params: {} },
        body,
        status: 201,
        authorise: () => {
          this.snags.assertMayLog(caller);
          return Promise.resolve();
        },
        work: (tx) => this.snags.create(tx, caller, body),
      }),
    );
  }

  @Route(editSnagRoute)
  @RequirePermission('snag:edit', onProject('snag:edit'))
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('snagId', idPipe) snagId: string,
    @Body(new ZodValidationPipe(editSnagRequestSchema)) body: EditSnagRequest,
  ): Promise<SnagDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.snags.edit(tx, { caller, id: snagId, expectedRowVersion }, body);
      return this.reads.detail(tx, caller, snagId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(assignSnagRoute)
  @RequirePermission('snag:assign', onProject('snag:assign'))
  async assign(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('snagId', idPipe) snagId: string,
    @Body(new ZodValidationPipe(assignSnagRequestSchema)) body: AssignSnagRequest,
  ): Promise<SnagDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const actor = {
      userId: caller.principal.userId,
      organisationId: caller.principal.orgId,
      participantId: scope.participantId ?? '',
    };
    return answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: assignSnagRoute.path, params: { snagId } },
        body,
        status: 200,
        authorise: (tx) => this.reads.visible(tx, caller, snagId),
        work: async (tx) => {
          // Read inside the work: a replay returns the stored answer and checks no version.
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await this.snags.assign(tx, { caller, actor, id: snagId, expectedRowVersion }, body);
          return snagId;
        },
      }),
    );
  }

  @Route(waiveSnagRoute)
  @RequirePermission('snag:close', onProject('snag:close'))
  async waive(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('snagId', idPipe) snagId: string,
    @Body(new ZodValidationPipe(waiveSnagRequestSchema)) body: WaiveSnagRequest,
  ): Promise<SnagDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template: waiveSnagRoute.path, params: { snagId } },
        body,
        status: 200,
        authorise: (tx) => this.reads.visible(tx, caller, snagId),
        work: async (tx) => {
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await this.snags.waive(tx, { caller, id: snagId, expectedRowVersion }, body);
          return snagId;
        },
      }),
    );
  }
}
