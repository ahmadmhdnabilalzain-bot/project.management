/** What the three controllers share: the caller, the company's transaction, paging and replays. */
import type { RouteContract } from '@pm/contracts';
import { Inject, Injectable } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal } from '../../platform/authz/index.js';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import { Database } from '../../platform/database/database.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  type InstantPosition,
  instantList,
  listScope,
} from '../../platform/http/cursor/instant-position.js';
import { CursorSigner } from '../../platform/http/cursor/signed-cursor.js';
import { nextLink } from '../../platform/http/next-link.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { type Buyer, buyerScope } from './purchasing.actor.js';
import type { ListQuery } from './purchasing.contract.js';
import { PurchasingError } from './purchasing.errors.js';

export function buyerOf(request: FastifyRequest, projectId: string): Buyer {
  const principal = getRequestPrincipal(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined) throw new PurchasingError('notFound');
  return { principal, projectId };
}

interface Command {
  readonly route: RouteContract;
  readonly pathParams?: Readonly<Record<string, string>>;
  readonly status: 200 | 201;
}

@Injectable()
export class PurchasingGateway {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(CursorSigner) private readonly cursors: CursorSigner,
    @Inject(IdempotencyService) private readonly idempotency: IdempotencyService,
  ) {}

  /** In the buying company's own scope: row security shows nothing of anybody else. */
  scoped<T>(buyer: Buyer, work: (tx: TenantTransaction) => Promise<T>): Promise<T> {
    return this.database.withScope(buyerScope(buyer), work);
  }

  /** A page whose cursor is signed for this list, this project and this company. */
  async list<T>(
    buyer: Buyer,
    reply: FastifyReply,
    at: { readonly name: string; readonly path: string },
    { limit, cursor }: ListQuery,
    read: (
      tx: TenantTransaction,
      limit: number,
      after: InstantPosition | undefined,
    ) => Promise<{ data: T[]; next: InstantPosition | null }>,
  ) {
    const list = instantList(at.name, 'createdAt desc,id desc');
    const { projectId, principal } = buyer;
    const scope = listScope(principal.tenantId, { projectId, organisationId: principal.orgId });
    const after = cursor === undefined ? undefined : this.cursors.decode(list, scope, cursor);
    const { data, next } = await this.scoped(buyer, (tx) => read(tx, limit, after));
    const nextCursor = next === null ? null : this.cursors.encode(list, scope, next);
    if (nextCursor !== null) {
      const path = at.path.replace('{projectId}', projectId);
      reply.header('link', nextLink(path, { limit: String(limit), cursor: nextCursor }));
    }
    return { data, page: { limit, nextCursor } };
  }

  /** A POST run once per `Idempotency-Key`, for this company on this project. */
  async once<T extends { readonly id: string; readonly rowVersion: number }>(
    buyer: Buyer,
    request: FastifyRequest,
    reply: FastifyReply,
    command: Command,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { principal, projectId } = buyer;
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: principal.tenantId,
        userId: principal.userId,
        key,
        projectId,
        scope: buyerScope(buyer),
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: command.route.path,
          pathParams: { ...command.pathParams, projectId },
          body: request.body ?? {},
        }),
      },
      async (tx) => {
        const body = await work(tx);
        const path = command.route.path.replace('{projectId}', projectId);
        return {
          status: command.status,
          headers: {
            ...(command.status === 201 ? { location: `${servedPath(path)}/${body.id}` } : {}),
            etag: formatRowVersionEtag(body.rowVersion),
            'content-type': 'application/json',
          },
          body,
        };
      },
    );
    void reply.status(response.status).headers({
      ...response.headers,
      ...(replayed ? { 'idempotent-replayed': 'true' } : {}),
    });
    return response.body as T;
  }
}
