/** The shared shape of the permit routes: who calls, the version, the key and the answer. */
import type { PermitDetail } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import type { Answered, PermitCommands } from './permit.commands.js';
import { permitForbidden } from './permit.errors.js';
import type { Caller, PermitReads } from './permit.read.js';
import type { Change } from './permit.service.js';

export interface At {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly permitId: string;
}

type Work = (tx: TenantTransaction, change: Change) => Promise<void>;

export const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};

export class PermitRequests {
  constructor(
    private readonly database: Pick<Database, 'withScope'>,
    private readonly reads: PermitReads,
    private readonly commands: PermitCommands,
  ) {}

  callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const scope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || scope === undefined) throw permitForbidden();
    const caller: Caller = { principal, projectId };
    return { caller, scope };
  }

  /** A `PATCH` or `PUT`: the version in `If-Match`, the permit and its new `ETag` out. */
  async change({ request, reply, projectId, permitId }: At, work: Work): Promise<PermitDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await work(tx, { caller, id: permitId, expectedRowVersion });
      return this.reads.detail(tx, caller, permitId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  /** A `POST` on one permit: the same under an idempotency key. */
  async command(
    { request, reply, projectId, permitId }: At,
    template: string,
    body: unknown,
    work: Work,
  ): Promise<PermitDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template, params: { permitId } },
        body,
        status: 200,
        authorise: (tx) => this.reads.visible(tx, caller, permitId),
        work: async (tx) => {
          // Read inside the work: a replay returns the stored answer and checks no version.
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await work(tx, { caller, id: permitId, expectedRowVersion });
          return permitId;
        },
      }),
    );
  }

  answer(reply: FastifyReply, result: Answered): PermitDetail {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }
}
