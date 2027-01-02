/** Handover's writes that are done at most once per key (conventions section 4). */
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { Database } from '../../platform/database/database.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { servedPath } from '../../platform/http/api-prefix.js';
import {
  DEFAULT_IDEMPOTENCY_OPTIONS,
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
  readonly collection: 'closeout-items' | 'handover-attestations' | 'handover-package-issues';
  /** `201` where the route creates; `200` where it moves a record on. */
  readonly status: 200 | 201;
}

/** Stored in place of a record too long to keep: a replay reads it again. */
interface Pointer {
  readonly readAgain: string;
}

const isPointer = (body: unknown): body is Pointer =>
  typeof body === 'object' && body !== null && 'readAgain' in body;

export interface OnceDependencies<T> {
  readonly idempotency: Pick<IdempotencyService, 'execute'>;
  readonly database: Pick<Database, 'withScope'>;
  /** The record as the caller may read it now; it authorises, as the route that reads it does. */
  readonly reread: (tx: TenantTransaction, id: string) => Promise<T>;
}

export async function runOnce<T extends { readonly id: string; readonly rowVersion: number }>(
  { idempotency, database, reread }: OnceDependencies<T>,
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
  let fresh: T | undefined;
  const result = await idempotency.execute(request, async (tx) => {
    const record = await work(tx);
    fresh = record;
    const size = Buffer.byteLength(JSON.stringify(record), 'utf8');
    const path = `/v1/projects/${caller.projectId}/${route.collection}/${record.id}`;
    return {
      status: route.status,
      headers: {
        'content-type': 'application/json',
        etag: formatRowVersionEtag(record.rowVersion),
        location: servedPath(path),
      },
      body: size > DEFAULT_IDEMPOTENCY_OPTIONS.maxBodyBytes ? { readAgain: record.id } : record,
    };
  });
  const { body } = result.response;
  if (!isPointer(body)) return result;
  if (fresh !== undefined && !result.replayed) {
    return { ...result, response: { ...result.response, body: fresh } };
  }
  const now = await database.withScope(scope, (tx) => reread(tx, body.readAgain));
  const etag = formatRowVersionEtag(now.rowVersion);
  const replayedHeaders = { ...result.response.headers, etag };
  return { ...result, response: { ...result.response, headers: replayedHeaders, body: now } };
}
