/** One idempotent command: key, fingerprint, replay, and one transaction around the work. */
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
import { callerOf, partyScope } from './programme.caller.js';
import type { ProgrammeCaller } from './programme.service.js';

export interface ProgrammeCommand {
  readonly route: RouteContract;
  readonly status: 200 | 201;
  readonly params: Readonly<Record<string, string>> & { readonly projectId: string };
  /** What makes two requests the same one: the body, and the version it was written against. */
  readonly body: unknown;
  readonly work: (
    tx: TenantTransaction,
    caller: ProgrammeCaller,
  ) => Promise<{ readonly body: unknown; readonly rowVersion?: number }>;
}

export async function runProgrammeCommand(
  idempotency: IdempotencyService,
  request: FastifyRequest,
  reply: FastifyReply,
  command: ProgrammeCommand,
): Promise<unknown> {
  const caller = callerOf(request);
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const { response, replayed } = await idempotency.execute(
    {
      tenantId: caller.tenantId,
      userId: caller.userId,
      projectId: command.params.projectId,
      scope: partyScope(caller, command.params.projectId),
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: command.route.path,
        pathParams: command.params,
        body: command.body,
      }),
    },
    async (tx) => {
      const done = await command.work(tx, caller);
      return {
        status: command.status,
        headers: {
          'content-type': 'application/json',
          ...(done.rowVersion === undefined ? {} : { etag: formatRowVersionEtag(done.rowVersion) }),
        },
        body: done.body,
      };
    },
  );
  reply.status(response.status);
  reply.headers(response.headers);
  if (replayed) reply.header('idempotent-replayed', 'true');
  return response.body;
}
