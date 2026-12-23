import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { Actor } from './form-template.repository.js';

interface CreateCommand<T> {
  readonly actor: Actor;
  readonly routeTemplate: string;
  readonly pathParams?: Record<string, string>;
  /** The validated request body, part of the fingerprint. */
  readonly body: unknown;
  readonly run: (tx: TenantTransaction) => Promise<T>;
  readonly headers: (created: T) => Record<string, string>;
}

/** Answers a `201` POST at most once per `Idempotency-Key` (conventions section 4). */
export async function createOnce<T>(
  idempotency: Pick<IdempotencyService, 'execute'>,
  request: FastifyRequest,
  reply: FastifyReply,
  command: CreateCommand<T>,
): Promise<T> {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const result = await idempotency.execute(
    {
      tenantId: command.actor.tenantId,
      userId: command.actor.userId,
      key,
      // Templates belong to a company and to no project: the key answers only for that company.
      scope: { tenantId: command.actor.tenantId, partyOrgId: command.actor.orgId },
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: command.routeTemplate,
        pathParams: command.pathParams ?? {},
        body: command.body,
      }),
    },
    async (tx) => {
      const created = await command.run(tx);
      return {
        status: 201,
        headers: { ...command.headers(created), 'content-type': 'application/json' },
        body: created,
      };
    },
  );
  void reply.status(result.response.status).headers({
    ...result.response.headers,
    ...(result.replayed ? { 'idempotent-replayed': 'true' } : {}),
  });
  return result.response.body as T;
}
