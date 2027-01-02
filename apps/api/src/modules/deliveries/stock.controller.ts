import {
  adjustStockRequestSchema,
  type AdjustStockRequest,
  adjustStockRoute,
  getStockBalanceRoute,
  getStockLedgerRoute,
  issueStockRequestSchema,
  type IssueStockRequest,
  issueStockRoute,
  listStockRoute,
  type StockBalance,
  type StockBalanceList,
  type StockLedger,
  stockQuerySchema,
  type StockQuery,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { Body, Controller, HttpCode, Inject, Param, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  getRequestPrincipal,
  getRequestScope,
  RequirePermission,
  type ResourceResolver,
} from '../../platform/authz/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { instantList, listScope } from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { Route } from '../../platform/http/route.decorator.js';
import { ZodValidationPipe } from '../../platform/http/zod-validation.pipe.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { type DeliveryCaller, deliveryResource } from './delivery.access.js';
import { deliveryForbidden } from './delivery.errors.js';
import { StockService } from './stock.service.js';

const idPipe = new ZodValidationPipe(z.uuid());
const BALANCES = instantList('site-stock', 'createdAt desc,id desc');
const MOVEMENTS = instantList('site-stock-ledger', 'recordedAt desc,id desc');

const stockRoute: ResourceResolver = (request) => {
  const principal = getRequestPrincipal(request);
  const projectId = z.uuid().safeParse((request.params as { projectId?: unknown }).projectId);
  return principal === undefined || !projectId.success
    ? undefined
    : deliveryResource(principal, projectId.data);
};
const requires = (permission: Permission) => RequirePermission(permission, stockRoute);

interface Write {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly path: string;
  readonly projectId: string;
  readonly balanceId: string;
  readonly body: unknown;
}

@Controller()
export class StockController {
  constructor(
    @Inject(StockService) private readonly service: StockService,
    @Inject(Database) private readonly database: Database,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
  ) {}

  @Route(listStockRoute)
  @requires('site_stock:view')
  async list(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Query(new ZodValidationPipe(stockQuerySchema)) { cursor, limit }: StockQuery,
  ): Promise<StockBalanceList> {
    const { caller, scope } = this.callerOf(request, projectId);
    const bound = listScope(scope.tenantId, { projectId });
    const after = cursor === undefined ? undefined : this.cursors.decode(BALANCES, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.list(tx, caller, after, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(BALANCES, bound, page.next),
    };
  }

  @Route(getStockBalanceRoute)
  @requires('site_stock:view')
  get(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('balanceId', idPipe) balanceId: string,
  ): Promise<StockBalance> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.database.withScope(scope, (tx) => this.service.get(tx, caller, balanceId));
  }

  @Route(getStockLedgerRoute)
  @requires('site_stock:view')
  async ledger(
    @Req() request: FastifyRequest,
    @Param('projectId', idPipe) projectId: string,
    @Param('balanceId', idPipe) balanceId: string,
    @Query(new ZodValidationPipe(stockQuerySchema)) { cursor, limit }: StockQuery,
  ): Promise<StockLedger> {
    const { caller, scope } = this.callerOf(request, projectId);
    const bound = listScope(scope.tenantId, { projectId, balanceId });
    const after = cursor === undefined ? undefined : this.cursors.decode(MOVEMENTS, bound, cursor);
    const page = await this.database.withScope(scope, (tx) =>
      this.service.ledger(tx, caller, balanceId, after, limit),
    );
    return {
      items: page.items,
      nextCursor: page.next === null ? null : this.cursors.encode(MOVEMENTS, bound, page.next),
    };
  }

  @Route(issueStockRoute)
  @HttpCode(200)
  @requires('site_stock:issue')
  issue(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('balanceId', idPipe) balanceId: string,
    @Body(new ZodValidationPipe(issueStockRequestSchema)) body: IssueStockRequest,
  ): Promise<StockBalance> {
    return this.once(
      { request, reply, path: issueStockRoute.path, projectId, balanceId, body },
      'site_stock:issue',
      (tx, caller) => this.service.issue(tx, caller, balanceId, body),
    );
  }

  @Route(adjustStockRoute)
  @HttpCode(200)
  @requires('site_stock:adjust')
  adjust(
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Param('projectId', idPipe) projectId: string,
    @Param('balanceId', idPipe) balanceId: string,
    @Body(new ZodValidationPipe(adjustStockRequestSchema)) body: AdjustStockRequest,
  ): Promise<StockBalance> {
    return this.once(
      { request, reply, path: adjustStockRoute.path, projectId, balanceId, body },
      'site_stock:adjust',
      (tx, caller) => this.service.adjust(tx, caller, balanceId, body),
    );
  }

  /** A movement made once, however often a phone on a poor connection sends it (R6). */
  private async once(
    { request, reply, path, projectId, balanceId, body }: Write,
    permission: 'site_stock:issue' | 'site_stock:adjust',
    write: (tx: TenantTransaction, caller: DeliveryCaller) => Promise<void>,
  ): Promise<StockBalance> {
    const { caller, scope } = this.callerOf(request, projectId);
    const header = request.headers[IDEMPOTENCY_KEY_HEADER];
    const key = parseIdempotencyKey(Array.isArray(header) ? header[0] : header, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: path,
          pathParams: { projectId, balanceId },
          body,
        }),
      },
      async (tx) => {
        await write(tx, caller);
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: await this.service.get(tx, caller, balanceId),
        };
      },
      // Asked before a stored answer is replayed, so that a key outlives no right.
      () => {
        this.service.assertMay(caller, permission);
        return Promise.resolve();
      },
    );
    reply.status(response.status);
    void reply.headers(response.headers);
    if (replayed) void reply.header('idempotent-replayed', 'true');
    return response.body as StockBalance;
  }

  private callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw deliveryForbidden();
    const caller: DeliveryCaller = { principal, projectId };
    return { caller, scope };
  }
}
