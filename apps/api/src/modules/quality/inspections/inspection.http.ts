/** What both inspection controllers share: the scope, the version in `If-Match` and the key. */
import type { InspectionDetail } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { getRequestPrincipal, getRequestScope } from '../../../platform/authz/index.js';
import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { Database } from '../../../platform/database/database.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { IDEMPOTENCY_KEY_HEADER } from '../../../platform/idempotency/index.js';
import type { InspectionKind } from './inspection.access.js';
import type { Answered, InspectionCommands } from './inspection.commands.js';
import { inspectionForbidden } from './inspection.errors.js';
import type { Caller, InspectionReads } from './inspection.read.js';
import type { Change } from './inspection.service.js';

export interface At {
  readonly request: FastifyRequest;
  readonly reply: FastifyReply;
  readonly projectId: string;
  readonly inspectionId: string;
}

export abstract class InspectionHttp {
  constructor(
    private readonly kind: InspectionKind,
    protected readonly database: Database,
    protected readonly commands: InspectionCommands,
    private readonly visibility: InspectionReads,
  ) {}

  /** A `PATCH` or `PUT`: the version in `If-Match`, the request and its new `ETag` out. */
  protected async change(
    { request, reply, projectId, inspectionId }: At,
    work: (tx: TenantTransaction, change: Change) => Promise<void>,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    const expectedRowVersion = parseIfMatch(request.headers['if-match']);
    const detail = await this.database.withScope(scope, async (tx) => {
      await work(tx, { caller, id: inspectionId, expectedRowVersion });
      return this.visibility.detail(tx, caller, inspectionId);
    });
    reply.header('etag', formatRowVersionEtag(detail.rowVersion));
    return detail;
  }

  /** A `POST`: the same under an idempotency key. */
  protected async command(
    { request, reply, projectId, inspectionId }: At,
    template: string,
    body: unknown,
    work: (tx: TenantTransaction, change: Change) => Promise<void>,
  ): Promise<InspectionDetail> {
    const { caller, scope } = this.callerOf(request, projectId);
    return this.answer(
      reply,
      await this.commands.run({
        caller,
        scope,
        keyHeader: keyOf(request),
        route: { template, params: { inspectionId } },
        body,
        status: 200,
        authorise: (tx) => this.visibility.visible(tx, caller, inspectionId),
        work: async (tx) => {
          // Read inside the work: a replay returns the stored answer and checks no version.
          const expectedRowVersion = parseIfMatch(request.headers['if-match']);
          await work(tx, { caller, id: inspectionId, expectedRowVersion });
          return inspectionId;
        },
      }),
    );
  }

  protected answer(reply: FastifyReply, result: Answered): InspectionDetail {
    reply.status(result.status);
    void reply.headers(result.headers);
    return result.body;
  }

  protected callerOf(request: FastifyRequest, projectId: string) {
    const principal = getRequestPrincipal(request);
    const requestScope = getRequestScope(request);
    // The guard answers 401 first; this only protects a route wired without it.
    if (principal === undefined || requestScope === undefined) throw inspectionForbidden();
    // The file sets are behind record grants, which read the acting company.
    const scope = { ...requestScope, partyOrgId: principal.orgId };
    const caller: Caller = { principal, projectId, kind: this.kind };
    return { caller, scope };
  }
}

export const keyOf = (request: FastifyRequest): string | undefined => {
  const header = request.headers[IDEMPOTENCY_KEY_HEADER];
  return Array.isArray(header) ? header[0] : header;
};
