import { Body, Controller, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  getRequestPrincipal,
  RequirePermission,
  type RequestPrincipal,
} from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { RequestValidationError } from '../../platform/errors/request-validation.error.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  type BlockerListResponse,
  type BlockerResponse,
  blockerSchema,
  getBlockerRoute,
  idParamSchema,
  listBlockersQuerySchema,
  listBlockersRoute,
  type ListBlockersQuery,
  raiseBlockerRequestSchema,
  type RaiseBlockerRequest,
  raiseBlockerRoute,
} from './blocker.contract.js';
import { blockerForbidden } from './blocker.errors.js';
import type { Blocker, BlockerViewer, RaisedBlocker } from './blocker.model.js';
import { raiseResource, readResource } from './blocker.resource.js';
import { BlockerService } from './blocker.service.js';

const idPipe = new ZodValidationPipe(idParamSchema);

export function toResponse(blocker: Blocker): BlockerResponse {
  // `parse` strips anything the response schema does not name.
  return blockerSchema.parse({
    ...blocker,
    createdAt: blocker.createdAt.toISOString(),
    updatedAt: blocker.updatedAt.toISOString(),
  });
}

export function encodeCursor(at: { createdAt: Date; id: string }): string {
  return Buffer.from(`${at.createdAt.toISOString()}|${at.id}`).toString('base64url');
}

export function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  const [instant = '', id = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(instant);
  if (Number.isNaN(createdAt.getTime()) || !idParamSchema.safeParse(id).success) {
    throw new RequestValidationError([{ path: 'cursor', message: 'Not a cursor of this list.' }]);
  }
  return { createdAt, id };
}

/** HTTP transport of the register: identify the caller, open the scope, call the service. */
@Controller()
export class BlockerController {
  constructor(
    @Inject(BlockerService) private readonly service: BlockerService,
    @Inject(Database) private readonly database: Database,
  ) {}

  @Route(listBlockersRoute)
  @RequirePermission('blocker:view', readResource)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listBlockersQuerySchema)) query: ListBlockersQuery,
  ): Promise<BlockerListResponse> {
    const { cursor, ...filter } = query;
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    const page = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.list(tx, viewer, { ...filter, after }),
    );
    return {
      items: page.items.map(toResponse),
      nextCursor: page.next === null ? null : encodeCursor(page.next),
    };
  }

  @Route(getBlockerRoute)
  @RequirePermission('blocker:view', readResource)
  async get(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('blockerId', idPipe) blockerId: string,
  ): Promise<BlockerResponse> {
    const blocker = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.get(tx, viewer, blockerId),
    );
    reply.header('etag', `"${String(blocker.rowVersion)}"`);
    return toResponse(blocker);
  }

  /**
   * Replay safety is the body's `clientId`, not the platform idempotency store: that store runs
   * its work in a tenant transaction, which cannot write a project-scoped (WSH) row.
   */
  @Route(raiseBlockerRoute)
  @RequirePermission('blocker:create', raiseResource)
  async raise(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Body(new ZodValidationPipe(raiseBlockerRequestSchema)) body: RaiseBlockerRequest,
  ): Promise<RaisedBlocker> {
    const raised = await this.scoped(request, projectId, (tx, viewer) =>
      this.service.raise(tx, viewer, body),
    );
    reply.status(raised.created ? 201 : 200);
    if (!raised.created) reply.header('idempotent-replayed', 'true');
    return raised;
  }

  private scoped<T>(
    request: FastifyRequest,
    projectId: string,
    work: (tx: TenantTransaction, viewer: BlockerViewer) => Promise<T>,
  ): Promise<T> {
    const principal: RequestPrincipal | undefined = getRequestPrincipal(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined) throw blockerForbidden();
    const { tenantId, orgId: partyOrgId } = principal;
    return this.database.withScope({ tenantId, projectId, partyOrgId }, (tx) =>
      work(tx, { principal, projectId }),
    );
  }
}
