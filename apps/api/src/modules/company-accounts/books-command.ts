import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { type BooksActor, booksScope } from './books-actor.js';

export interface BooksCommand {
  readonly route: RouteContract;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly body: unknown;
}

/** A POST on the books, run once per `Idempotency-Key` in the company's own scope. */
export async function createOnce<T extends { readonly rowVersion: number }>(
  idempotency: IdempotencyService,
  actor: BooksActor,
  request: FastifyRequest,
  reply: FastifyReply,
  command: BooksCommand,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const { response, replayed } = await idempotency.execute(
    {
      tenantId: actor.tenantId,
      userId: actor.userId,
      key,
      scope: booksScope(actor),
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: command.route.path,
        pathParams: command.pathParams,
        body: command.body,
      }),
    },
    async (tx) => {
      const body = await work(tx);
      return {
        status: 201,
        headers: {
          etag: formatRowVersionEtag(body.rowVersion),
          'content-type': 'application/json',
        },
        body,
      };
    },
    () => Promise.resolve(),
  );
  void reply.status(response.status).headers({
    ...response.headers,
    ...(replayed ? { 'idempotent-replayed': 'true' } : {}),
  });
  return response.body as T;
}
