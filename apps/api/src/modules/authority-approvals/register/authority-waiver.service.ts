/** Asks the developer to waive a requirement. The answer arrives through the approval engine. */
import { assertRowVersionMatches } from '../../../platform/concurrency/index.js';
import type { AuditWriter } from '../../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { Clock } from '../../../platform/events/clock.js';
import type { MoneyGuard } from '../../../platform/money-guard/index.js';
import type { ActorContext } from '../../platform/workflow/ports.js';
import type { WorkflowEngineService } from '../../platform/workflow/workflow-engine.service.js';
import { countsAsMet } from '../domain/requirement-state.js';
import { type Caller, speaksFor } from './authority.access.js';
import { forbidden, notOpen, requirementNotFound } from './authority.errors.js';
import { type AuthorityRegisterReads, isWaiverPending } from './authority-register.read.js';
import type {
  AuthorityRegisterRepository,
  RequirementRow,
} from './authority-register.repository.js';
import { ensureWaiverChain, WAIVER_TEMPLATE_KEY } from './authority-waiver.chain.js';
import { AUTHORITY_REQUIREMENT_RECORD_TYPE } from './authority-waiver.registration.js';

/** The item open again. The run stays named: the engine has the next request follow it. */
const NO_WAIVER = {
  decision: 'open',
  waiverReason: null,
  waiverRequestedBy: null,
  waiverRequestedByOrgId: null,
  waivedAt: null,
  waivedBy: null,
} as const;

export interface WaiverDependencies {
  readonly repository: AuthorityRegisterRepository;
  readonly reads: Pick<AuthorityRegisterReads, 'judged'>;
  readonly engine: Pick<WorkflowEngineService, 'submit' | 'get' | 'systemWithdraw'>;
  readonly moneyGuard: Pick<MoneyGuard, 'checkAll'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly clock: Clock;
}

export class AuthorityWaiverService {
  constructor(private readonly deps: WaiverDependencies) {}

  async request(
    tx: TenantTransaction,
    caller: Caller,
    change: {
      readonly id: string;
      readonly expectedRowVersion: number;
      readonly actor: ActorContext;
    },
    reason: string,
  ): Promise<void> {
    const { repository, engine, moneyGuard, audit } = this.deps;
    const { principal, projectId } = caller;
    const row = await repository.find(tx, projectId, change.id, { lock: true });
    if (row === null) throw requirementNotFound();
    if (!speaksFor(caller, row.obtainedByOrgId)) throw forbidden();
    assertRowVersionMatches(change.expectedRowVersion, row.rowVersion);
    const state = (await this.deps.reads.judged(tx, projectId)).find(
      (item) => item.row.id === row.id,
    )?.state;
    if (
      row.decision !== 'open' ||
      isWaiverPending(row) ||
      state === undefined ||
      countsAsMet(state)
    ) {
      throw notOpen();
    }
    moneyGuard.checkAll({ reason });
    // Before the engine: it asks who may approve, which reads who asked.
    await repository.update(
      tx,
      row.id,
      {
        waiverReason: reason,
        waiverRequestedBy: principal.userId,
        waiverRequestedByOrgId: principal.orgId,
      },
      principal.userId,
    );
    if (row.waiverInstanceId !== null) await this.closeReturned(tx, row.waiverInstanceId);
    await ensureWaiverChain(tx, row.tenantId);
    const snapshot = await engine.submit(tx, {
      actor: change.actor,
      record: { type: AUTHORITY_REQUIREMENT_RECORD_TYPE, id: row.id },
      templateKey: WAIVER_TEMPLATE_KEY,
      factsPublic: { requirementId: row.id },
      extraConstraints: [{ stepKey: 'approve', actorNot: ['instance.submitter'] }],
      ...(row.waiverInstanceId === null ? {} : { previousInstanceId: row.waiverInstanceId }),
    });
    await repository.update(tx, row.id, { waiverInstanceId: snapshot.state.id }, principal.userId);
    await audit.record(tx, {
      actorType: 'user',
      actorId: principal.userId,
      action: 'authority_requirement.waiver_requested',
      recordType: AUTHORITY_REQUIREMENT_RECORD_TYPE,
      recordId: row.id,
      after: { instanceId: snapshot.state.id },
    });
  }

  /**
   * A request is about the item as it stood: a new file, another obtainer or a new answer makes it
   * lapse, so the developer never decides on something that is gone.
   */
  async lapse(tx: TenantTransaction, row: RequirementRow, actorId: string | null): Promise<void> {
    // A decided waiver is the developer's answer and stays. A withdrawn row still has a request.
    const pending = row.decision !== 'waived' && row.waiverRequestedBy !== null;
    if (!pending || row.waiverInstanceId === null) return;
    await this.closeReturned(tx, row.waiverInstanceId);
    await this.deps.repository.update(
      tx,
      row.id,
      { waiverReason: null, waiverRequestedBy: null, waiverRequestedByOrgId: null },
      actorId,
    );
    await this.deps.audit.record(tx, {
      ...(actorId === null
        ? { actorType: 'system' as const }
        : { actorType: 'user' as const, actorId }),
      action: 'authority_requirement.waiver_lapsed',
      recordType: AUTHORITY_REQUIREMENT_RECORD_TYPE,
      recordId: row.id,
      after: { instanceId: row.waiverInstanceId },
    });
  }

  /**
   * An authority has judged the item: a request to waive it is about something that has changed, and
   * a screen that still shows the old state is told it is stale. The latest event counts, so a
   * visit that failed also ends a waiver granted before it.
   */
  async judged(
    tx: TenantTransaction,
    projectId: string,
    id: string,
    verdict: { readonly failed: boolean; readonly actorId: string },
  ): Promise<void> {
    const { actorId, failed } = verdict;
    await this.lapseMoved(tx, projectId, [id], actorId);
    const row = await this.deps.repository.find(tx, projectId, id, { lock: true });
    if (row === null) return;
    const ended = failed && row.decision === 'waived';
    await this.deps.repository.update(tx, id, ended ? NO_WAIVER : {}, actorId);
    if (!ended) return;
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId,
      action: 'authority_requirement.waiver_ended',
      recordType: AUTHORITY_REQUIREMENT_RECORD_TYPE,
      recordId: id,
      after: { instanceId: row.waiverInstanceId },
    });
  }

  /** The same for the rows a rerun of the rules changed, whoever or whatever made it run. */
  async lapseMoved(
    tx: TenantTransaction,
    projectId: string,
    ids: readonly string[],
    actorId: string | null,
  ): Promise<void> {
    // In turn: the transaction holds one connection.
    for (const id of ids) {
      const row = await this.deps.repository.find(tx, projectId, id, { lock: true });
      if (row !== null) await this.lapse(tx, row, actorId);
    }
  }

  /**
   * A turned-down request waits in the engine for its sender to send it again. Whoever may ask
   * now need not be of that company, so the old one is closed and the new one follows it.
   */
  private async closeReturned(tx: TenantTransaction, instanceId: string): Promise<void> {
    const { engine } = this.deps;
    const { state } = await engine.get(tx, instanceId);
    if (state.status !== 'closed') {
      await engine.systemWithdraw(tx, { instanceId, reasonCode: 'voided' });
    }
  }
}
