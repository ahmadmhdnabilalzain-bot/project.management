/**
 * `POST` of a cost code, at most once per key (conventions section 4), in one participant-scoped
 * transaction. The stored answer is the id alone: no amount is kept for a replay.
 */
import { createCostCodeRoute, type CreateCostCode } from '@pm/contracts';
import type { RequestScope } from '../../platform/database/scope-transaction.js';
import {
  fingerprintRequest,
  IDEMPOTENCY_KEY_HEADER,
  type IdempotencyService,
  parseIdempotencyKey,
  type StoredResponse,
} from '../../platform/idempotency/index.js';
import type { BudgetCaller, BudgetDecisions } from './budget.decisions.js';
import { budgetForbidden } from './budget.errors.js';
import type { BudgetService } from './budget.service.js';

export interface BudgetCommand {
  readonly caller: BudgetCaller;
  readonly scope: RequestScope;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export class BudgetCommands {
  constructor(
    private readonly budgets: BudgetService,
    private readonly idempotency: Pick<IdempotencyService, 'execute'>,
    private readonly decisions: Pick<BudgetDecisions, 'may'>,
  ) {}

  create(
    { caller, scope, headers }: BudgetCommand,
    body: CreateCostCode,
  ): Promise<{ readonly response: StoredResponse; readonly replayed: boolean }> {
    // Before the key is looked up, so a replay is refused to whoever lost the permission.
    if (!this.decisions.may(caller, 'budget:edit')) throw budgetForbidden();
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
        routeTemplate: createCostCodeRoute.path,
        pathParams: { projectId: caller.projectId },
        body,
      }),
    };
    return this.idempotency.execute(request, async (tx) => ({
      status: 201,
      headers: { 'content-type': 'application/json' },
      body: { id: await this.budgets.create(tx, caller, body) },
    }));
  }
}
