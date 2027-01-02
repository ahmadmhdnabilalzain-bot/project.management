/** The shell of a `POST` on one report: who asks, the version read and the idempotency key. */
import type { NcrDetail } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../../platform/authz/index.js';
import { parseIfMatch } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import type { Caller } from '../inspections/inspection.read.js';
import type { Answered, RecordCommands } from '../record.commands.js';
import type { NcrChange } from './ncr.changes.js';
import { ncrForbidden } from './ncr.errors.js';
import type { NcrReads } from './ncr.read.js';

export interface At {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly ncrId: string;
}

export function callerOf(request: FastifyRequest, projectId: string) {
  const principal = getRequestPrincipal(request);
  const scope = getRequestScope(request);
  // The guard answers 401 first; this only protects a route wired without it.
  if (principal === undefined || scope === undefined) throw ncrForbidden();
  const caller: Caller = { principal, projectId };
  return { caller, scope };
}

export const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};

export function answer(reply: FastifyReply, result: Answered<NcrDetail>): NcrDetail {
  reply.status(result.status);
  void reply.headers(result.headers);
  return result.body;
}

export class NcrActions {
  constructor(
    private readonly commands: RecordCommands<NcrDetail>,
    private readonly reads: Pick<NcrReads, 'visible'>,
  ) {}

  async run(
    { request, reply, projectId, ncrId }: At,
    template: string,
    body: unknown,
    work: (tx: TenantTransaction, change: NcrChange) => Promise<void>,
  ): Promise<NcrDetail> {
    const { caller, scope } = callerOf(request, projectId);
    return answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template, params: { ncrId } },
        body,
        status: 200,
        authorise: (tx) => this.reads.visible(tx, caller, ncrId),
        work: async (tx) => {
          // Read inside the work: a replay returns the stored answer and checks no version.
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await work(tx, { caller, id: ncrId, expectedRowVersion });
          return ncrId;
        },
      }),
    );
  }
}
