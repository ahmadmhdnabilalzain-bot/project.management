/** The idempotent shell of the POSTs that change a requirement: one transaction, key included. */
import type { AuthorityRequirement } from '@pm/contracts';
import { formatRowVersionEtag } from '../../../platform/concurrency/index.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { Caller } from './authority.access.js';
import type { AuthorityRegisterReads } from './authority-register.read.js';

export interface Answered {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: AuthorityRequirement;
}

export interface Command {
  readonly caller: Caller;
  readonly scope: RequestScope;
  readonly keyHeader: string | undefined;
  /** The route and what was sent: the same key with anything else is refused. */
  readonly routeTemplate: string;
  readonly requirementId: string;
  readonly body: unknown;
  /** Asked before a stored answer is replayed, so that a key outlives no right. */
  readonly authorise: () => void;
  readonly work: (tx: TenantTransaction) => Promise<void>;
}

export class AuthorityRegisterCommands {
  constructor(
    private readonly reads: Pick<AuthorityRegisterReads, 'detail'>,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
  ) {}

  async run(command: Command): Promise<Answered> {
    const { caller, scope, routeTemplate, requirementId, body } = command;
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
          routeTemplate,
          pathParams: { projectId: caller.projectId, requirementId },
          body,
        }),
      },
      async (tx) => {
        await command.work(tx);
        const detail = await this.reads.detail(tx, caller, requirementId);
        return {
          status: 200,
          headers: {
            'content-type': 'application/json',
            etag: formatRowVersionEtag(detail.rowVersion),
          },
          body: detail,
        };
      },
      () => {
        command.authorise();
        return Promise.resolve();
      },
    );
    return {
      status: response.status,
      headers: replayed ? { ...response.headers, 'idempotent-replayed': 'true' } : response.headers,
      body: response.body as AuthorityRequirement,
    };
  }
}
