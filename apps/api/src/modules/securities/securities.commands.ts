/**
 * `POST` of a bond or a policy, at most once per key (conventions section 4), in one
 * participant-scoped transaction. The stored answer holds no amount.
 */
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
import type { Permission } from '@pm/policy';
import type { SecurityCaller, SecurityDecisions } from './securities.decisions.js';
import { securityForbidden } from './securities.errors.js';

export interface SecurityCommand {
  readonly caller: SecurityCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface CreateSecurity {
  readonly permission: Permission;
  readonly routeTemplate: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly create: (tx: TenantTransaction) => Promise<{ id: string; rowVersion: number }>;
}

export class SecurityCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<SecurityDecisions, 'may'>,
  ) {}

  create(
    { caller, scope, headers }: SecurityCommand,
    command: CreateSecurity,
  ): Promise<{ readonly response: StoredResponse; readonly replayed: boolean }> {
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, command.permission)) throw securityForbidden();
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
        routeTemplate: command.routeTemplate,
        pathParams: { projectId: caller.projectId },
        body: command.body,
      }),
    };
    const collection = command.routeTemplate.replace('{projectId}', caller.projectId);
    return this.idempotency.execute(request, async (tx) => {
      const created = await command.create(tx);
      return {
        status: 201,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(created.rowVersion),
          location: servedPath(`${collection}/${created.id}`),
        },
        body: created,
      };
    });
  }
}
