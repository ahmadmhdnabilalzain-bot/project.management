import {
  createWorkflowDelegationRoute,
  workflowDelegationCreateSchema,
  type WorkflowDelegation,
  type WorkflowDelegations,
} from '@pm/contracts';
import type { Principal } from '@pm/policy';
import type { Database } from '../../../platform/database/database.js';
import type { RequestScope } from '../../../platform/database/scope-transaction.js';
import { RequestValidationError } from '../../../platform/errors/request-validation.error.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
} from '../../../platform/idempotency/index.js';
import type { DelegationService } from './delegation.service.js';
import type { DelegationRow } from './persistence/delegation-repository.js';
import { actorOf } from './step-decision.commands.js';

export interface DelegationCaller {
  readonly principal: Principal;
  readonly scope: RequestScope;
  readonly projectId: string;
}

/** The HTTP-facing commands of delegations: key, body and transaction around the service. */
export class DelegationCommands {
  constructor(
    private readonly delegations: DelegationService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly database: Pick<Database, 'withScope'>,
  ) {}

  async create(
    caller: DelegationCaller,
    headers: Readonly<Record<string, string | string[] | undefined>>,
    body: unknown,
  ): Promise<{ readonly delegation: WorkflowDelegation; readonly replayed: boolean }> {
    const key = parseIdempotencyKey(headers[IDEMPOTENCY_KEY_HEADER], 'required');
    if (key === undefined) {
      throw new Error('A required idempotency key is never undefined.');
    }
    const parsed = workflowDelegationCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw RequestValidationError.fromZod(parsed.error);
    }
    const request = requestOf(caller);
    const result = await this.idempotency.execute(
      {
        tenantId: caller.principal.tenantId,
        userId: caller.principal.userId,
        key,
        fingerprint: fingerprintRequest({
          method: 'POST',
          routeTemplate: createWorkflowDelegationRoute.path,
          pathParams: { projectId: caller.projectId },
          body,
        }),
        scope: caller.scope,
      },
      async (tx) => ({
        status: 201,
        headers: { 'content-type': 'application/json' },
        body: view(await this.delegations.create(tx, request, parsed.data)),
      }),
      () => {
        this.delegations.assertMayDelegate(request);
        return Promise.resolve();
      },
    );
    return {
      delegation: result.response.body as WorkflowDelegation,
      replayed: result.replayed,
    };
  }

  async list(caller: DelegationCaller): Promise<WorkflowDelegations> {
    return this.database.withScope(caller.scope, (tx) =>
      this.delegations.list(tx, requestOf(caller)),
    );
  }

  async revoke(caller: DelegationCaller, id: string): Promise<void> {
    await this.database.withScope(caller.scope, (tx) =>
      this.delegations.revoke(tx, requestOf(caller), id),
    );
  }
}

const requestOf = ({ principal, scope, projectId }: DelegationCaller) => ({
  principal,
  actor: actorOf(principal, scope),
  projectId,
});

const view = (row: DelegationRow): WorkflowDelegation => ({
  id: row.id,
  delegatorUserId: row.delegatorUserId,
  delegateUserId: row.delegateUserId,
  startsOn: row.startsOn,
  endsOn: row.endsOn,
  templateKey: row.templateKey,
});
