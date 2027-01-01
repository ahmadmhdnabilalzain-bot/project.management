/** Handover's writes that are done at most once per key (conventions section 4). */
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { HandoverCaller } from './handover.access.js';

export interface HandoverCommand {
  readonly caller: HandoverCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface HandoverCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

export interface OnceRoute {
  readonly template: string;
  readonly params: Readonly<Record<string, string>>;
  readonly body: unknown;
  /** The collection of the record under the project, for `Location`. */
  readonly collection: 'closeout-items' | 'handover-attestations' | 'tocs';
  /** `201` where the route creates; `200` where it moves a record on. */
  readonly status: 200 | 201;
}

export function runOnce<T extends { readonly id: string; readonly rowVersion: number }>(
  idempotency: Pick<IdempotencyService, 'execute'>,
  { caller, scope, headers }: HandoverCommand,
  route: OnceRoute,
  work: (tx: TenantTransaction) => Promise<T>,
): Promise<HandoverCommandResult> {
  const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const request = {
    tenantId: caller.principal.tenantId,
    userId: caller.principal.userId,
    projectId: caller.projectId,
    scope,
    key,
    fingerprint: fingerprintRequest({
      method: 'POST',
      routeTemplate: route.template,
      pathParams: { projectId: caller.projectId, ...route.params },
      body: route.body,
    }),
  };
  return idempotency.execute(request, async (tx) => {
    const record = await work(tx);
    const path = `/v1/projects/${caller.projectId}/${route.collection}/${record.id}`;
    return {
      status: route.status,
      headers: {
        'content-type': 'application/json',
        etag: formatRowVersionEtag(record.rowVersion),
        location: servedPath(path),
      },
      body: record,
    };
  });
}
