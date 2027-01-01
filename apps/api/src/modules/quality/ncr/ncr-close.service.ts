/** Closing after a passed re-inspection, and the later check that the prevention works (R-17). */
import { ncrClosedV1, type NcrCostState } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { InspectionRepository } from '../inspections/inspection.repository.js';
import type { NcrChange, NcrWrites } from './ncr.changes.js';
import {
  costDecisionRequired,
  ncrForbidden,
  ncrNotClosed,
  reinspectionRequired,
} from './ncr.errors.js';
import type { NcrRepository, StoredNcr } from './ncr.repository.js';

const PASSED: ReadonlySet<string> = new Set(['approved', 'approved_with_comments']);

export interface NcrCloseDependencies {
  readonly repository: NcrRepository;
  readonly writes: NcrWrites;
  readonly inspections: Pick<InspectionRepository, 'find'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly outbox: Pick<Outbox, 'emit'>;
  readonly clock: Clock;
}

export class NcrCloseService {
  constructor(private readonly deps: NcrCloseDependencies) {}

  async close(tx: TenantTransaction, change: NcrChange): Promise<void> {
    const { writes, repository, clock } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'reviewer',
      permission: 'ncr:close',
      from: ['re_inspection'],
      otherwise: reinspectionRequired,
    });
    const { principal } = change.caller;
    // Nobody closes their own work, whatever roles they hold (R-54). The policy bars the raiser
    // (`ncr:close` is maker-checker); whoever proposed the action is barred here.
    const proposed = await repository.responses(tx, ncr.id);
    if (proposed.some((response) => response.submittedBy === principal.userId)) {
      throw ncrForbidden();
    }
    await this.assertPassed(tx, ncr);
    if (ncr.costState === 'pending_decision') throw costDecisionRequired();
    await writes.touch(tx, change.caller, ncr.id, {
      status: 'closed',
      closedBy: principal.userId,
      closedAt: clock.now(),
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.closed');
    await this.announce(tx, change, ncr);
  }

  async checkEffectiveness(tx: TenantTransaction, change: NcrChange, note: string): Promise<void> {
    const { writes, moneyGuard, clock } = this.deps;
    const ncr = await writes.held(tx, change, {
      side: 'reviewer',
      permission: 'ncr:verify',
      from: ['closed'],
      otherwise: ncrNotClosed,
    });
    moneyGuard.checkAll({ note });
    await writes.touch(tx, change.caller, ncr.id, {
      status: 'effectiveness_checked',
      effectivenessCheckedBy: change.caller.principal.userId,
      effectivenessCheckedAt: clock.now(),
      effectivenessNote: note,
    });
    await writes.record(tx, change.caller, ncr.id, 'ncr.effectiveness_checked');
  }

  private async assertPassed(tx: TenantTransaction, ncr: StoredNcr): Promise<void> {
    const request =
      ncr.reinspectionRequestId === null
        ? null
        : await this.deps.inspections.find(tx, ncr.reinspectionRequestId);
    if (request === null || !PASSED.has(request.status)) throw reinspectionRequired();
  }

  private async announce(
    tx: TenantTransaction,
    { caller }: NcrChange,
    ncr: StoredNcr,
  ): Promise<void> {
    await this.deps.outbox.emit(tx, ncrClosedV1, {
      aggregateId: ncr.id,
      aggregateVersion: ncr.rowVersion + 1,
      projectId: caller.projectId,
      actor: { type: 'user', id: caller.principal.userId },
      payload: {
        ncr_id: ncr.id,
        responsible_org_id: ncr.responsibleOrgId,
        cost_state: ncr.costState as NcrCostState,
      },
    });
  }
}
