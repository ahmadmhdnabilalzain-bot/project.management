import {
  activateItpRoute,
  closeItpRoute,
  createItpRoute,
  editItpRoute,
  getItpRoute,
  type ItpDetail,
  type ItpList,
  listItpsQuerySchema,
  listItpsRoute,
  type ListItpsQuery,
  submitItpRoute,
  writeItpRequestSchema,
  type WriteItpRequest,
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
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import { inspectionRoute as onProject } from '../inspections/inspection.resource.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { Command, RecordCommands } from '../record.commands.js';
import { ItpCommands, type ItpReceipt } from './itp.commands.js';
import { itpForbidden } from './itp.errors.js';
import { ItpReads } from './itp.read.js';
import { type ItpChange, ItpService } from './itp.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('itps', 'createdAt desc,id desc');

function callerOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined || scope === undefined) throw itpForbidden();
  const caller: Caller = { principal, projectId };
  return { caller, scope };
}

const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};

interface At {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly itpId: string;
}

/** Identify the caller, open the scope, call the service. */
@Controller()
export class ItpController {
  constructor(
    @Inject(ItpService) private readonly service: ItpService,
    @Inject(ItpReads) private readonly reads: ItpReads,
    @Inject(ItpCommands) private readonly commands: RecordCommands<ItpReceipt>,
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listItpsRoute)
  @RequirePermission('itp:view', onProject('itp:view'))
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listItpsQuerySchema)) query: ListItpsQuery,
  ): Promise<ItpList> {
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

  @Route(getItpRoute)
  @RequirePermission('itp:view', onProject('itp:view'))
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itpId', idPipe) itpId: string,
  ): Promise<ItpDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const detail = await this.database.withScope(scope, (tx) =>
      this.reads.detail(tx, caller, itpId),
    );
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(createItpRoute)
  @RequirePermission('itp:create', onProject('itp:create'))
  async create(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(writeItpRequestSchema)) body: WriteItpRequest,
  ): Promise<ItpDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return this.answer(reply, {
      caller,
      scope,
      keyHeader: keyOf(request),
      route: { template: createItpRoute.path, params: {} },
      body,
      status: 201,
      authorise: () => {
        this.service.assertMayCreate(caller);
        return Promise.resolve();
      },
      work: (tx) => this.service.create(tx, caller, body),
    });
  }

  @Route(editItpRoute)
  @RequirePermission('itp:edit', onProject('itp:edit'))
  async edit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itpId', idPipe) itpId: string,
    @Body(new ZodValidationPipe(writeItpRequestSchema)) body: WriteItpRequest,
  ): Promise<ItpDetail> {
    const { caller, scope } = callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await this.service.edit(tx, { caller, id: itpId, expectedRowVersion }, body);
      return this.reads.detail(tx, caller, itpId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  @Route(submitItpRoute)
  @RequirePermission('itp:submit', onProject('itp:submit'))
  submit(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itpId', idPipe) itpId: string,
  ): Promise<ItpDetail> {
    const { scope } = callerOf(request, projectId);
    const at = { request, reply, projectId, itpId };
    return this.command(at, submitItpRoute.path, (tx, change) =>
      this.service.submit(tx, change, {
        userId: change.caller.principal.userId,
        organisationId: change.caller.principal.orgId,
        participantId: scope.participantId ?? '',
      }),
    );
  }

  @Route(activateItpRoute)
  @RequirePermission('itp:submit', onProject('itp:submit'))
  activate(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itpId', idPipe) itpId: string,
  ): Promise<ItpDetail> {
    const at = { request, reply, projectId, itpId };
    return this.command(at, activateItpRoute.path, (tx, change) =>
      this.service.activate(tx, change),
    );
  }

  @Route(closeItpRoute)
  @RequirePermission('itp:submit', onProject('itp:submit'))
  close(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('itpId', idPipe) itpId: string,
  ): Promise<ItpDetail> {
    const at = { request, reply, projectId, itpId };
    return this.command(at, closeItpRoute.path, (tx, change) => this.service.close(tx, change));
  }

  /** A `POST` on one plan: the version read and the idempotency key. */
  private async command(
    { request, reply, projectId, itpId }: At,
    template: string,
    work: (tx: TenantTransaction, change: ItpChange) => Promise<void>,
  ): Promise<ItpDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return this.answer(reply, {
      caller,
      scope,
      keyHeader: keyOf(request),
      route: { template, params: { itpId } },
      body: {},
      status: 200,
      authorise: (tx) => this.reads.visible(tx, caller, itpId),
      work: async (tx) => {
        // Read inside the work: a repeated request changes nothing and checks no version.
        const expectedRowVersion = parseIfMatch(request.headers['if-match']);
        await work(tx, { caller, id: itpId, expectedRowVersion });
        return itpId;
      },
    });
  }

  /** Runs the write once, then answers with the plan as the caller may read it now. */
  private async answer(reply: FastifyReply, command: Command): Promise<ItpDetail> {
    const { status, headers, body } = await this.commands.run(command);
    const detail = await this.database.withScope(command.scope, (tx) =>
      this.reads.detail(tx, command.caller, body.id),
    );
    reply.status(status);
    void reply.headers({ ...headers, etag: formatRowVersionEtag(detail.rowVersion) });
    return detail;
  }
}
