import type { FastifyReply, FastifyRequest } from 'fastify';
import type { RequestPrincipal } from '../../platform/authz/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import { trainingScope } from './training.shared.js';

export interface TrainingCommand {
  readonly principal: RequestPrincipal;
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly status: 200 | 201;
}

/** Runs a command at most once per `Idempotency-Key`, in the caller's own scope. */
export async function runOnce<T>(
  idempotency: IdempotencyService,
  command: TrainingCommand,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<T> {
  const { principal, request, reply, projectId } = command;
  const key = parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const result = await idempotency.execute(
    {
      tenantId: principal.tenantId,
      userId: principal.userId,
      key,
      fingerprint: fingerprintRequest({
        method: 'POST',
        routeTemplate: command.routeTemplate,
        pathParams: { ...command.pathParams, projectId, orgId: principal.orgId },
        body: request.body,
      }),
      projectId,
      scope: trainingScope(principal, projectId),
    },
    async (tx) => ({
      status: command.status,
      headers: { 'content-type': 'application/json' },
      body: await work(tx),
    }),
  );
  if (result.replayed) reply.header('idempotent-replayed', 'true');
  reply.status(result.response.status).headers(result.response.headers);
  return result.response.body as T;
}
