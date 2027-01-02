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
import { type CompanyActor, companyScope } from './company-actor.js';
import { answeringRefusals } from './document-refusals.js';

export interface CompanyCommand {
  readonly route: RouteContract;
  readonly pathParams: Readonly<Record<string, string>>;
  /** What the fingerprint covers. It must hold no value that could be guessed back from a hash. */
  readonly body: unknown;
  /** Read after the work, so a command may answer 201 only when it made something. */
  readonly status: 200 | 201 | (() => 200 | 201);
}

/**
 * A POST of a company's papers, run once per `Idempotency-Key` in the company's own scope.
 * `authorise` runs before a stored answer is looked at, so it is never replayed to a caller who
 * has lost the right.
 */
export async function runOnce<T extends object>(
  idempotency: IdempotencyService,
  actor: CompanyActor,
  request: FastifyRequest,
  reply: FastifyReply,
  command: CompanyCommand,
  authorise: (tx: TenantTransaction) => Promise<unknown>,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const { response, replayed } = await answeringRefusals(() =>
    idempotency.execute(
      {
        tenantId: actor.tenantId,
        userId: actor.userId,
        key,
        scope: companyScope(actor),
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
          status: typeof command.status === 'function' ? command.status() : command.status,
          headers: {
            // A versioned record answers with its version, for the next If-Match.
            ...('rowVersion' in body && typeof body.rowVersion === 'number'
              ? { etag: formatRowVersionEtag(body.rowVersion) }
              : {}),
            'content-type': 'application/json',
          },
          body,
        };
      },
      authorise,
    ),
  );
  void reply.status(response.status).headers({
    ...response.headers,
    ...(replayed ? { 'idempotent-replayed': 'true' } : {}),
  });
  return response.body as T;
}
