import type { RouteContract } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { actorOf } from './actor.js';

export interface Command {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly route: RouteContract;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly body: unknown;
  /** Where the work runs when it is more than the tenant: a project, or a company's key. */
  readonly scope?: RequestScope;
}

/** A creating command of a company route: once per `Idempotency-Key`, answered 201. */
export async function createdOnce<Body>(
  idempotency: IdempotencyService,
  { request, reply, route, pathParams, body, scope }: Command,
  work: (tx: TenantTransaction) => Promise<Body>,
): Promise<Body> {
  const actor = actorOf(request);
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const result = await idempotency.execute(
    {
      tenantId: actor.tenantId,
      userId: actor.userId,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: route.path,
        pathParams,
        body,
      }),
      ...(scope === undefined ? {} : { scope }),
    },
    async (tx) => ({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: await work(tx),
    }),
  );
  void reply.status(result.response.status).headers({
    ...result.response.headers,
    ...(result.replayed ? { 'idempotent-replayed': 'true' } : {}),
  });
  return result.response.body as Body;
}
