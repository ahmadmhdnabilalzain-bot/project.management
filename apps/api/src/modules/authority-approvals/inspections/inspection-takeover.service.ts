/**
 * A chain of visits whose host left the project (ruling on M12-3a). Without a host nobody can ask
 * for the next visit or close its comments, so another main contractor takes the whole chain: its
 * visits, and the comments that were the old company's.
 */
import { authorityInspectionTakenOverV1 } from '@pm/contracts';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { Outbox } from '../../../platform/events/outbox.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { Caller } from '../register/authority.access.js';
import { forbidden, referenceInvalid, requirementNotFound } from '../register/authority.errors.js';
import type { ActionRuns } from './action-workflow/action.runs.js';
import { mayNameHost, mayRequest, takeOverChoices } from './inspection.access.js';
import { visitNotOpen } from './inspection.errors.js';
import { type AuthorityVisitRepository, VISIT_RECORD_TYPE } from './inspection.repository.js';

export interface TakeOverDependencies {
  readonly visits: AuthorityVisitRepository;
  readonly runs: Pick<ActionRuns, 'start'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly outbox: Pick<Outbox, 'emit'>;
}

export interface TakeOver {
  readonly visitId: string;
  /** The main contractor that takes the chain. */
  readonly orgId: string;
  readonly actor: ActorContext;
}

export class AuthorityTakeOverService {
  constructor(private readonly deps: TakeOverDependencies) {}

  assertMayAsk(caller: Caller): void {
    if (!mayRequest(caller) && !mayNameHost(caller)) throw forbidden();
  }

  async takeOver(tx: TenantTransaction, caller: Caller, change: TakeOver): Promise<void> {
    const { visits, runs, audit, outbox } = this.deps;
    const { projectId, principal } = caller;
    this.assertMayAsk(caller);
    const asked = await visits.find(tx, projectId, change.visitId);
    if (asked === null) throw requirementNotFound();
    await visits.lockChain(tx, projectId, asked.chainRootId);
    // Read again under the lock: a take-over that went first has already named the new host.
    const visit = await visits.find(tx, projectId, asked.id, { lock: true });
    if (visit === null) throw requirementNotFound();
    const from = visit.hostOrgId;
    const situation = await visits.situationOf(tx, projectId, from);
    if (situation.hostTakesPart) throw visitNotOpen();
    if (!takeOverChoices(caller, situation).includes(change.orgId)) {
      throw mayNameHost(caller) ? referenceInvalid('orgId') : forbidden();
    }
    const chain = await visits.chain(tx, projectId, visit.chainRootId);
    const moved = chain.filter((one) => one.hostOrgId === from);
    for (const one of moved) {
      await visits.update(tx, one.id, { hostOrgId: change.orgId }, principal.userId);
    }
    const actions = await visits.actionsOf(
      tx,
      projectId,
      chain.map((one) => one.id),
    );
    let comments = 0;
    for (const action of actions) {
      if (action.status === 'closed') continue;
      if (action.assignedOrgId === from) {
        const to = { assignedOrgId: change.orgId, assignedUserId: null };
        await visits.updateAction(tx, action.id, to, principal.userId);
        comments += 1;
      }
      // The people asked to do open work are chosen when its run starts, so it starts again.
      if (action.status === 'open') {
        await runs.start(tx, { actionId: action.id, actor: change.actor });
      }
    }
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_inspection.taken_over',
      recordType: VISIT_RECORD_TYPE,
      recordId: visit.id,
      before: { hostOrgId: from },
      after: { hostOrgId: change.orgId, visits: moved.length, comments },
    });
    await outbox.emit(tx, authorityInspectionTakenOverV1, {
      aggregateId: visit.id,
      aggregateVersion: visit.rowVersion + 1,
      projectId,
      actor: { type: 'user', id: principal.userId },
      payload: { from_org_id: from, host_org_id: change.orgId },
    });
  }
}
