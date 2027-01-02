/**
 * `POST` of terms or of a back-charge, at most once per key (conventions section 4), in one
 * participant-scoped transaction. The stored answer holds no amount and no text.
 */
import type { SubcontractCreated } from '@pm/contracts';
import type { Permission } from '@pm/policy';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { SubcontractCaller, SubcontractDecisions } from './subcontracts.decisions.js';
import { subcontractForbidden } from './subcontracts.errors.js';

export interface SubcontractCommand {
  readonly caller: SubcontractCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface CreateUnderSubcontract {
  readonly permission: Permission;
  readonly routeTemplate: string;
  readonly contractId: string;
  readonly body: Readonly<Record<string, unknown>>;
  readonly create: (tx: TenantTransaction) => Promise<SubcontractCreated>;
}

export class SubcontractCommands {
  constructor(
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<SubcontractDecisions, 'may'>,
  ) {}

  create(
    { caller, scope, headers }: SubcontractCommand,
    command: CreateUnderSubcontract,
  ): Promise<{ readonly response: StoredResponse; readonly replayed: boolean }> {
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, command.permission)) throw subcontractForbidden();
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
        pathParams: { projectId: caller.projectId, contractId: command.contractId },
        body: command.body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => ({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: await command.create(tx),
    }));
  }
}
