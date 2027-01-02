/**
 * The `POST` routes, at most once per key (conventions section 4), in one participant-scoped
 * transaction. A stored answer holds nothing private: a register row has no amount, and a route
 * whose record is private keeps its identifier and reads it again.
 */
import type { Permission } from '@pm/policy';
import { formatRowVersionEtag } from '../../platform/concurrency/index.js';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { ContractCaller } from '../contracts/index.js';
import type { VariationDecisions } from './variation.decisions.js';
import { variationForbidden } from './variation.errors.js';

export interface VariationCommand {
  readonly caller: ContractCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface VariationCommandResult {
  readonly response: StoredResponse;
  readonly replayed: boolean;
}

export interface VariationRoute {
  readonly template: string;
  readonly params: Record<string, string>;
  readonly body?: unknown;
  readonly status: number;
  /** Asked before the key is looked up, so a replay is refused to whoever lost the permission. */
  readonly permission: Permission;
}

export class VariationCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<VariationDecisions, 'may'>,
  ) {}

  run<T extends { readonly rowVersion: number }>(
    { caller, scope, headers }: VariationCommand,
    route: VariationRoute,
    work: (tx: TenantTransaction) => Promise<T>,
  ): Promise<VariationCommandResult> {
    if (!this.decisions.may(caller, route.permission)) throw variationForbidden();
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
        body: route.body ?? {},
      }),
    };
    return this.idempotency.execute(request, async (tx) => {
      const detail = await work(tx);
      return {
        status: route.status,
        headers: {
          'content-type': 'application/json',
          etag: formatRowVersionEtag(detail.rowVersion),
        },
        body: detail,
      };
    });
  }
}
