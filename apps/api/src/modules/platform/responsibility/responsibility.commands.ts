import { formatRowVersionEtag, parseIfMatch } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../../platform/idempotency/index.js';
import {
  createResponsibilityRoute,
  type CreateResponsibilityRequest,
  type ResponsibilityRowResponse,
  responsibilityRowSchema,
  retireResponsibilityRoute,
  type RetireResponsibilityRequest,
} from './responsibility.contract.js';
import type { ResponsibilityRow, ResponsibilityViewer } from './responsibility.model.js';
import type { ResponsibilityService } from './responsibility.service.js';

export interface ResponsibilityCommandRequest {
  readonly viewer: ResponsibilityViewer;
  /** Names the acting company, so a stored answer never passes from one company to another. */
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>;
}

export interface ResponsibilityCommandResult {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ResponsibilityRowResponse;
}

export function toRowResponse(row: ResponsibilityRow): ResponsibilityRowResponse {
  // `parse` strips anything the response schema does not name.
  return responsibilityRowSchema.parse({
    ...row,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

const stored = (status: number, row: ResponsibilityRow): StoredResponse => ({
  status,
  headers: {
    'content-type': 'application/json',
    etag: formatRowVersionEtag(row.rowVersion),
  },
  body: toRowResponse(row),
});

/** The idempotent shell of the two keyed writes (conventions section 4). */
export class ResponsibilityCommands {
  constructor(
    private readonly service: ResponsibilityService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  create(
    request: ResponsibilityCommandRequest,
    body: CreateResponsibilityRequest,
  ): Promise<ResponsibilityCommandResult> {
    return this.once(
      request,
      { template: createResponsibilityRoute.path, params: {}, body },
      async (tx) => stored(201, await this.service.create(tx, request.viewer, body)),
    );
  }

  retire(
    request: ResponsibilityCommandRequest,
    rowId: string,
    body: RetireResponsibilityRequest,
  ): Promise<ResponsibilityCommandResult> {
    return this.once(
      request,
      { template: retireResponsibilityRoute.path, params: { rowId }, body },
      // `If-Match` is read inside the work: a replay returns the stored answer.
      async (tx) =>
        stored(
          200,
          await this.service.retire(tx, request.viewer, rowId, {
            ...body,
            expectedRowVersion: parseIfMatch(request.headers['if-match']),
          }),
        ),
    );
  }

  private async once(
    { viewer, scope, headers }: ResponsibilityCommandRequest,
    route: { template: string; params: Record<string, string>; body: unknown },
    work: (tx: TenantTransaction) => Promise<StoredResponse>,
  ): Promise<ResponsibilityCommandResult> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: viewer.principal.tenantId,
        userId: viewer.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.template,
          pathParams: { projectId: viewer.projectId, ...route.params },
          body: route.body,
        }),
      },
      work,
      (tx) => this.service.assertMayEdit(tx, viewer),
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as ResponsibilityRowResponse,
    };
  }
}
