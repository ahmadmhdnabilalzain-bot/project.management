/** The idempotent shell of the module's POSTs: one transaction, key included. */
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { Caller } from './register/authority.access.js';

export interface Answered<Body> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Body;
}

export interface IdempotentPost<Body> {
  readonly caller: Caller;
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
  /** The route and what was sent: the same key with anything else is refused. */
  readonly routeTemplate: string;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly status: 200 | 201;
  /** Asked before a stored answer is replayed, so that a key outlives no right. */
  readonly authorise: () => void;
  /** Does the change and reads the answer. */
  readonly work: (tx: TenantTransaction) => Promise<Body>;
}

export async function runIdempotentPost<Body extends { readonly rowVersion: number }>(
  idempotency: Pick<IdempotencyService, 'execute'>,
  post: IdempotentPost<Body>,
): Promise<Answered<Body>> {
  const { caller, scope, routeTemplate, pathParams, body } = post;
  const key = parseIdempotencyKey(post.keyHeader, 'required');
  if (key === undefined) throw new Error('A required idempotency key is never undefined.');
  const { response, replayed } = await idempotency.execute(
    {
      tenantId: caller.principal.tenantId,
      userId: caller.principal.userId,
      key,
      scope,
      fingerprint: fingerprintRequest({ method: 'POST', routeTemplate, pathParams, body }),
    },
    async (tx) => {
      const answer = await post.work(tx);
      return {
        status: post.status,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(answer.rowVersion),
        },
        body: answer,
      };
    },
    () => {
      post.authorise();
      return Promise.resolve();
    },
  );
  return {
    status: response.status,
    headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
    body: response.body as Body,
  };
}
