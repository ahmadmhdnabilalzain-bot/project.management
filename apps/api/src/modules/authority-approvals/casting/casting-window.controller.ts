import {
  type CastingWindow,
  type CastingWindowCast,
  castingWindowCastSchema,
  type CastingWindowList,
  type ListCastingWindowsQuery,
  listCastingWindowsQuerySchema,
  listCastingWindowsRoute,
  recordCastingRoute,
} from '@pm/contracts';
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
} from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import { Database } from '../../../platform/database/database.js';
import { instantList, listScope } from '../../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../../platform/http/zod-validation.pipe.js';
import { registerRoute } from '../register/authority.access.js';
import { CastingWindowService } from './casting-window.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const CURSOR = instantList('casting-windows', '-validFrom');

@Controller()
export class CastingWindowController {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CastingWindowService) private readonly windows: CastingWindowService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listCastingWindowsRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(listCastingWindowsQuerySchema)) query: ListCastingWindowsQuery,
  ): Promise<CastingWindowList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const bound = listScope(caller.principal.tenantId, { projectId });
    const after =
      query.cursor === undefined ? undefined : this.cursors.decode(CURSOR, bound, query.cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.windows.list(tx, caller, {
        limit: query.limit,
        ...(after === undefined ? {} : { after }),
      }),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(CURSOR, bound, page.next),
    };
  }

  /** The guard asks for the read; the service asks who may record a pour. */
  @Route(recordCastingRoute)
  @RequirePermission('authority_inspection:view', registerRoute)
  @HttpCode(200)
  async recordCast(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('windowId', idPipe) id: string,
    @Body(new ZodValidationPipe(castingWindowCastSchema)) body: CastingWindowCast,
  ): Promise<CastingWindow> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const window = await this.database.withScope(scope, (tx) =>
      this.windows.recordCast(tx, caller, { id, expectedRowVersion }, body),
    );
    reply.header('etag', formatRowVersionEtag(window.rowVersion));
    return window;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    if (principal === undefined || scope === undefined) {
      throw new Error('A guarded route ran without a principal.');
    }
    return { caller: { principal, projectId }, scope };
  }
}
