/** The idempotent shell of the writes (conventions section 4): one transaction, key included. */
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../platform/idempotency/index.js';
import type { Caller } from './inspections/inspection.read.js';

/** A record as a write answers it. One that is never changed has no version, so no `ETag`. */
interface Versioned {
  readonly rowVersion?: number;
}

export interface Answered<Detail> {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: Detail;
}

export interface Command {
  readonly caller: Caller;
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
  /** The route and what was sent: the same key with anything else is refused. */
  readonly route: { readonly template: string; readonly params: Record<string, string> };
  readonly body: unknown;
  readonly status: 200 | 201;
  /** Asked before a stored answer is replayed, so that a key outlives no right. */
  readonly authorise: (tx: TenantTransaction) => Promise<unknown>;
  /** Does the change and names the record it changed. */
  readonly work: (tx: TenantTransaction) => Promise<string>;
}

export class RecordCommands<Detail extends Versioned> {
  constructor(
    private readonly reads: {
      detail(tx: TenantTransaction, caller: Caller, id: string): Promise<Detail>;
    },
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async run(command: Command): Promise<Answered<Detail>> {
    const { caller, scope, route, body, status } = command;
    const key = parseIdempotencyKey(command.keyHeader, 'required');
    if (key === undefined) throw new Error('A required idempotency key is never undefined.');
    const { response, replayed } = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        scope,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: route.template,
          pathParams: { projectId: caller.projectId, ...route.params },
          body,
        }),
      },
      async (tx) => {
        const detail = await this.reads.detail(tx, caller, await command.work(tx));
        return {
          status,
          headers: {
            'content-type': 'application/json',
            ...(detail.rowVersion === undefined
              ? {}
              : { etag: formatRowVersionEtag(detail.rowVersion) }),
          },
          body: detail,
        };
      },
      command.authorise,
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as Detail,
    };
  }
}
