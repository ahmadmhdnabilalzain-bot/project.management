/** Marking a comment's work done, and a second person confirming or sending it back. */
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { Caller } from '../register/authority.access.js';
import { forbidden, requirementNotFound } from '../register/authority.errors.js';
import { ACTION_STEPS } from './action-workflow/action.chain.js';
import type { ActionRuns } from './action-workflow/action.runs.js';
import { mayConfirm, mayMarkDone } from './inspection.access.js';
import { actionNotOpen } from './inspection.errors.js';
import type { ActionRow, AuthorityVisitRepository } from './inspection.repository.js';
import type { Versioned } from './inspection-visit.service.js';

export interface ActionDependencies {
  readonly visits: AuthorityVisitRepository;
  readonly runs: ActionRuns;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
}

export type ActionChange = Versioned & { readonly actor: ActorContext };

export class AuthorityActionService {
  constructor(private readonly deps: ActionDependencies) {}

  async done(tx: TenantTransaction, caller: Caller, change: ActionChange): Promise<void> {
    const action = await this.held(tx, caller, change, mayMarkDone, 'open');
    // Work sent back from My Work has no run yet: the next one starts here.
    await this.deps.runs.ensureFixStep(tx, { actionId: action.id, actor: change.actor });
    await this.deps.runs.decide(tx, {
      actionId: action.id,
      stepKey: ACTION_STEPS.fix,
      actor: change.actor,
      outcome: 'approved',
    });
  }

  async close(tx: TenantTransaction, caller: Caller, change: ActionChange): Promise<void> {
    const action = await this.held(tx, caller, change, mayConfirm, 'done');
    await this.deps.runs.decide(tx, {
      actionId: action.id,
      stepKey: ACTION_STEPS.confirm,
      actor: change.actor,
      outcome: 'approved',
    });
  }

  async reopen(
    tx: TenantTransaction,
    caller: Caller,
    change: ActionChange,
    reason: string,
  ): Promise<void> {
    const { runs, moneyGuard } = this.deps;
    const action = await this.held(tx, caller, change, mayConfirm, 'done');
    moneyGuard.checkAll({ reason });
    await runs.decide(tx, {
      actionId: action.id,
      stepKey: ACTION_STEPS.confirm,
      actor: change.actor,
      outcome: 'rejected',
      comment: reason,
    });
    // At once, so whoever fixes it has the work item back.
    await runs.start(tx, { actionId: action.id, actor: change.actor });
  }

  private async held(
    tx: TenantTransaction,
    caller: Caller,
    change: Versioned,
    may: typeof mayMarkDone,
    status: 'open' | 'done',
  ): Promise<ActionRow> {
    const { visits } = this.deps;
    const action = await visits.findAction(tx, caller.projectId, change.id, { lock: true });
    if (action === null) throw requirementNotFound();
    const visit = await visits.find(tx, caller.projectId, action.inspectionId);
    if (visit === null) throw requirementNotFound();
    if (!may(caller, action, visit)) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, action.rowVersion);
    if (action.status !== status) throw actionNotOpen();
    return action;
  }
}
