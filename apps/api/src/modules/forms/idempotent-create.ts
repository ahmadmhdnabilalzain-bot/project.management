import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  type IdempotentRequest,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { Actor } from './form-template.repository.js';

interface Command {
  readonly actor: Actor;
  readonly routeTemplate: string;
  readonly pathParams?: Record<string, string>;
  /** The validated request body, part of the fingerprint. */
  readonly body: unknown;
}

interface CreateCommand<T> extends Command {
  readonly run: (tx: TenantTransaction) => Promise<T>;
  readonly headers: (created: T) => Record<string, string>;
}

/** The request a forms command claims its `Idempotency-Key` with, which every command needs. */
export function commandRequest(
  request: FastifyRequest,
  { actor, routeTemplate, pathParams, body }: Command,
): IdempotentRequest {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  return {
    tenantId: actor.tenantId,
    userId: actor.userId,
    key,
    // Templates belong to a company and to no project: the key answers only for that company.
    scope: { tenantId: actor.tenantId, partyOrgId: actor.orgId },
    fingerprint: fingerprintRequest({
      method: 'POST',
      routeTemplate,
      pathParams: pathParams ?? {},
      body,
    }),
  };
}

/** Answers a `201` POST at most once per `Idempotency-Key` (conventions section 4). */
export async function createOnce<T>(
  idempotency: Pick<IdempotencyService, 'execute'>,
  request: FastifyRequest,
  reply: FastifyReply,
  command: CreateCommand<T>,
): Promise<T> {
  const result = await idempotency.execute(commandRequest(request, command), async (tx) => {
    const created = await command.run(tx);
    return {
      status: 201,
      headers: { ...command.headers(created), 'content-type': 'application/json' },
      body: created,
    };
  });
  void reply.status(result.response.status).headers({
    ...result.response.headers,
    ...(result.replayed ? { 'idempotent-replayed': 'true' } : {}),
  });
  return result.response.body as T;
}
