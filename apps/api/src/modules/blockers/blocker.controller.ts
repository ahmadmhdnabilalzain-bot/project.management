import { Body, Controller, Headers, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { formatRowVersionEtag, parseIfMatch } from '../../platform/concurrency/index.js';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
  type RequestPrincipal,
} from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  type AcknowledgeRequest,
  acknowledgeBlockerRoute,
  cancelBlockerRoute,
  type CancelRequest,
  cancelRequestSchema,
  reassignBlockerRoute,
  type ReassignRequest,
  reassignRequestSchema,
  redateBlockerRoute,
  type RedateRequest,
  redateRequestSchema,
  type StepBody,
  acknowledgeRequestSchema,
  confirmBlockerRoute,
  escalateBlockerRoute,
  reopenBlockerRoute,
  reopenRequestSchema,
  resolveBlockerRoute,
  type StepRequest,
  stepRequestSchema,
  type BlockerListResponse,
  type BlockerResponse,
  blockerSummaryQuerySchema,
  type BlockerSummary,
  type BlockerSummaryQuery,
  getBlockerRoute,
  getBlockerSummaryRoute,
  idParamSchema,
  listBlockersQuerySchema,
  listBlockersRoute,
  type ListBlockersQuery,
  raiseBlockerRequestSchema,
  type RaiseBlockerRequest,
  raiseBlockerRoute,
  type BlockerDetail,
  type BlockerDirectory,
  blockerChoicesRoute,
  getBlockerDirectoryRoute,
  type EditBlockerRequest,
  editBlockerRequestSchema,
  editBlockerRoute,
} from '@pm/contracts';
import {
  type BlockerCommandRequest,
  type BlockerCommandResult,
  BlockerCommands,
  toResponse,
} from './blocker.commands.js';
import { BlockerEditing } from './blocker.editing.js';
import { blockerForbidden } from './blocker.errors.js';
import { BlockerReading } from './blocker.reading.js';
import type { BlockerViewer, RaisedBlocker } from './blocker.model.js';
import type { BlockerStep } from './blocker.lifecycle.rules.js';
import {
  assignResource,
  choicesResource,
  closeResource,
  acknowledgeResource,
  editResource,
  raiseResource,
  readResource,
} from './blocker.resource.js';
import { BlockerService } from './blocker.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

const CURSOR = instantList('blockers', 'createdAt desc,id desc');

/** HTTP transport of the register: identify the caller, open the scope, call the service. */
@Controller()
export class BlockerController {
  constructor(
    @Inject(BlockerService) private readonly service: BlockerService,
    @Inject(Database) private readonly database: Database,
    @Inject(BlockerCommands) private readonly commands: BlockerCommands,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(BlockerReading) private readonly reading: BlockerReading,
    @Inject(BlockerEditing) private readonly editing: BlockerEditing,
  ) {}

  @Route(listBlockersRoute)
  @RequirePermission('blocker:view', readResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listBlockersQuerySchema)) query: ListBlockersQuery,
  ): Promise<BlockerListResponse> {
    const { cursor, ...filter } = query;
    const scope = listScope(getRequestPrincipal(request)?.tenantId ?? '', { projectId, ...filter });
    const after = cursor === undefined ? undefined : this.cursors.decode(CURSOR, scope, cursor);
    const page = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.list(tx, viewer, { ...filter, after }),
    );
    return {
      items: page.items.map(toResponse),
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, scope, page.next),
    };
  }

  @Route(blockerChoicesRoute)
  @RequirePermission('blocker:create', choicesResource)
  choices(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<BlockerDirectory> {
    return this.scoped(request, projectId, (tx, viewer) =>
      this.reading.directory(tx, viewer, { forRaising: true }),
    );
  }

  @Route(getBlockerSummaryRoute)
  @RequirePermission('blocker:view', readResource)
  summary(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(blockerSummaryQuerySchema)) query: BlockerSummaryQuery,
  ): Promise<BlockerSummary> {
    return this.scoped(request, projectId, (tx, viewer) => this.service.summary(tx, viewer, query));
  }

  @Route(getBlockerRoute)
  @RequirePermission('blocker:view', readResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
  ): Promise<BlockerDetail> {
    const blocker = await this.scoped(request, projectId, (tx, viewer) =>
      this.reading.detail(tx, viewer, blockerId),
    );
    reply.header('etag', formatRowVersionEtag(blocker.rowVersion));
    return blocker;
  }

  @Route(getBlockerDirectoryRoute)
  @RequirePermission('blocker:view', readResource)
  directory(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
  ): Promise<BlockerDirectory> {
    return this.scoped(request, projectId, (tx, viewer) => this.reading.directory(tx, viewer));
  }

  @Route(editBlockerRoute)
  @RequirePermission('blocker:edit', editResource)
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Body(new ZodValidationPipe(editBlockerRequestSchema)) body: EditBlockerRequest,
  ): Promise<BlockerResponse> {
    const version = parseIfMatch(ifMatch);
    const blocker = await this.scoped(request, projectId, (tx, viewer) =>
      this.editing.edit(tx, viewer, blockerId, version, body),
    );
    reply.header('etag', formatRowVersionEtag(blocker.rowVersion));
    return toResponse(blocker);
  }

  @Route(raiseBlockerRoute)
  @RequirePermission('blocker:create', raiseResource)
  async raise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(raiseBlockerRequestSchema)) body: RaiseBlockerRequest,
  ): Promise<RaisedBlocker> {
    return this.answer(reply, await this.commands.raise(this.caller(request, projectId), body));
  }

  @Route(acknowledgeBlockerRoute)
  @RequirePermission('blocker:acknowledge', acknowledgeResource)
  acknowledge(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(acknowledgeRequestSchema)) body: AcknowledgeRequest,
  ): Promise<BlockerResponse> {
    return this.step('acknowledge', { request, reply, projectId, blockerId }, body);
  }

  @Route(resolveBlockerRoute)
  @RequirePermission('blocker:acknowledge', acknowledgeResource)
  resolve(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(stepRequestSchema)) body: StepRequest,
  ): Promise<BlockerResponse> {
    return this.step('resolve', { request, reply, projectId, blockerId }, body);
  }

  @Route(confirmBlockerRoute)
  @RequirePermission('blocker:close', closeResource)
  confirm(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(stepRequestSchema)) body: StepRequest,
  ): Promise<BlockerResponse> {
    return this.step('confirm', { request, reply, projectId, blockerId }, body);
  }

  @Route(reopenBlockerRoute)
  @RequirePermission('blocker:close', closeResource)
  reopen(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(reopenRequestSchema)) body: StepRequest,
  ): Promise<BlockerResponse> {
    return this.step('reopen', { request, reply, projectId, blockerId }, body);
  }

  @Route(escalateBlockerRoute)
  @RequirePermission('blocker:edit', editResource)
  escalate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(stepRequestSchema)) body: StepRequest,
  ): Promise<BlockerResponse> {
    return this.step('escalate', { request, reply, projectId, blockerId }, body);
  }

  @Route(redateBlockerRoute)
  @RequirePermission('blocker:edit', editResource)
  redate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(redateRequestSchema)) body: RedateRequest,
  ): Promise<BlockerResponse> {
    return this.step('redate', { request, reply, projectId, blockerId }, body);
  }

  @Route(cancelBlockerRoute)
  @RequirePermission('blocker:close', closeResource)
  cancel(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(cancelRequestSchema)) body: CancelRequest,
  ): Promise<BlockerResponse> {
    return this.step('cancel', { request, reply, projectId, blockerId }, body);
  }

  @Route(reassignBlockerRoute)
  @RequirePermission('blocker:assign', assignResource)
  reassign(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
    @Body(new ZodValidationPipe(reassignRequestSchema)) body: ReassignRequest,
  ): Promise<BlockerResponse> {
    return this.step('reassign', { request, reply, projectId, blockerId }, body);
  }

  /** One life cycle step: the key and `If-Match` in, the blocker and its new `ETag` out. */
  private async step(
    step: BlockerStep,
    at: { request: FastifyRequest; reply: FastifyReply; projectId: string; blockerId: string },
    body: StepBody,
  ): Promise<BlockerResponse> {
    const caller = this.caller(at.request, at.projectId);
    return this.answer(at.reply, await this.commands.step(caller, step, at.blockerId, body));
  }

  private answer<T>(reply: FastifyReply, result: BlockerCommandResult<T>): T {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  private caller(request: FastifyRequest, projectId: string): BlockerCommandRequest {
    const principal: RequestPrincipal | undefined = getRequestPrincipal(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined) throw blockerForbidden();
    const { tenantId, orgId: partyOrgId } = principal;
    // The participant too: the engine's clocks belong to the person who started them.
    const scope = { ...getRequestScope(request), tenantId, projectId, partyOrgId };
    return {
      viewer: { principal, projectId },
      scope,
      headers: request.headers,
      transaction: (work) => this.database.withScope(scope, work),
    };
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: BlockerViewer) => Promise<T>,
  ): Promise<T> {
    const { transaction, viewer } = this.caller(request, projectId);
    return transaction((tx) => work(tx, viewer));
  }
}
