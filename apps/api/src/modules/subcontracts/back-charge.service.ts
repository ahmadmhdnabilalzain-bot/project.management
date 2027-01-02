/**
 * Back-charges (`docs/design/commercial.md` section 4; spec 05 §5.7, R-22): raised with evidence and
 * a costed basis, notified, then answered by the subcontractor through the main contractor, or
 * withdrawn. The database holds the same steps. Applying one belongs to the certificates (C-7).
 */
import { randomUUID } from 'node:crypto';
import {
  type AnswerBackCharge,
  backChargeAllows,
  type BackChargeDetail,
  type BackChargeStatus,
  type BackChargeStep,
  type NotifyBackCharge,
  type RaiseBackCharge,
  type SubcontractCreated,
  type WithdrawBackCharge,
} from '@pm/contracts';
import type { Permission } from '@pm/policy';
import { eq } from 'drizzle-orm';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import { addDays, civilDate, dubaiDateOf } from '../../platform/calendar/civil-date.js';
import { StaleVersionError } from '../../platform/concurrency/index.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { NumberingService } from '../../platform/numbering/index.js';
import { type BackChargeRow, summaryOf } from './back-charge.present.js';
import { backCharge } from './persistence/schema.js';
import { ownSubcontract } from './subcontracts.access.js';
import type { SubcontractCaller, SubcontractDecisions } from './subcontracts.decisions.js';
import {
  agreedAboveCharged,
  dateInvalid,
  redactedMoneyError,
  stepNotAllowed,
  subcontractNotFound,
} from './subcontracts.errors.js';
import { termsOf } from './subcontracts.service.js';

export interface BackChargeDependencies {
  readonly decisions: Pick<SubcontractDecisions, 'require' | 'may'>;
  readonly audit: Pick<AuditWriter, 'record'>;
  readonly numbering: Pick<NumberingService, 'allocateNumber'>;
  readonly clock: Clock;
}

interface Change {
  readonly step: BackChargeStep;
  readonly permission: Permission;
  readonly action: string;
  readonly values: (
    tx: TenantTransaction,
    row: BackChargeRow,
  ) => Promise<Partial<typeof backCharge.$inferInsert>>;
}

export class BackChargeService {
  constructor(private readonly deps: BackChargeDependencies) {}

  async get(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
  ): Promise<BackChargeDetail> {
    await this.deps.decisions.require(tx, caller, 'back_charge:view');
    return this.detail(caller, await this.visible(tx, caller, id));
  }

  async raise(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    contractId: string,
    input: RaiseBackCharge,
  ): Promise<SubcontractCreated> {
    await this.deps.decisions.require(tx, caller, 'back_charge:create');
    await ownSubcontract(tx, caller, contractId);
    const { formatted: ref } = await this.deps.numbering.allocateNumber(tx, {
      projectId: caller.projectId,
      series: 'BC',
    });
    const id = randomUUID();
    const now = this.deps.clock.now();
    await this.storing(() =>
      tx.insert(backCharge).values({
        ...input,
        id,
        ref,
        tenantId: caller.principal.tenantId,
        projectId: caller.projectId,
        contractId,
        createdBy: caller.principal.userId,
        createdAt: now,
        updatedAt: now,
      }),
    );
    await this.note(tx, caller, 'raised', id);
    return { id, ref };
  }

  change(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
    input: RaiseBackCharge,
    rowVersion: number,
  ): Promise<BackChargeDetail> {
    return this.step(tx, caller, id, rowVersion, {
      step: 'change',
      permission: 'back_charge:edit',
      action: 'changed',
      values: () => Promise.resolve(input),
    });
  }

  notify(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
    input: NotifyBackCharge,
    rowVersion: number,
  ): Promise<BackChargeDetail> {
    return this.step(tx, caller, id, rowVersion, {
      step: 'notify',
      permission: 'back_charge:edit',
      action: 'notified',
      values: async (inner, row) => {
        if (input.notifiedOn > this.today()) throw dateInvalid();
        // The window is the one in force on the day of the notice; without one no clock runs (R-30).
        const [terms] = await termsOf(inner, row.contractId).limit(1);
        const days = terms?.backChargeResponseDays ?? null;
        return {
          status: 'notified',
          notifiedOn: input.notifiedOn,
          responseDueOn: days === null ? null : addDays(civilDate(input.notifiedOn), days),
        };
      },
    });
  }

  answer(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
    input: AnswerBackCharge,
    rowVersion: number,
  ): Promise<BackChargeDetail> {
    return this.step(tx, caller, id, rowVersion, {
      step: 'answer',
      permission: 'back_charge:approve',
      action: input.status,
      values: (_, row) => {
        const noticed = row.notifiedOn;
        if (noticed === null || input.answeredOn < noticed || input.answeredOn > this.today()) {
          throw dateInvalid();
        }
        const agreed = input.agreedAmountMinor ?? null;
        if (agreed !== null && agreed > row.amountMinor) throw agreedAboveCharged();
        return Promise.resolve({
          status: input.status,
          answeredOn: input.answeredOn,
          answerNote: input.note,
          agreedAmountMinor: agreed,
        });
      },
    });
  }

  withdraw(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
    input: WithdrawBackCharge,
    rowVersion: number,
  ): Promise<BackChargeDetail> {
    return this.step(tx, caller, id, rowVersion, {
      step: 'withdraw',
      permission: 'back_charge:close',
      action: 'withdrawn',
      values: () => Promise.resolve({ status: 'withdrawn', withdrawnReason: input.reason }),
    });
  }

  /**
   * One step on a locked row. Whether the caller may is decided before the lock: a lock needs the
   * update policy, which hides the row from everybody else.
   */
  private async step(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
    rowVersion: number,
    change: Change,
  ): Promise<BackChargeDetail> {
    await this.deps.decisions.require(tx, caller, 'back_charge:view');
    await this.visible(tx, caller, id);
    await this.deps.decisions.require(tx, caller, change.permission);
    const [row] = await tx.select().from(backCharge).where(eq(backCharge.id, id)).for('update');
    if (row === undefined) throw subcontractNotFound();
    if (row.rowVersion !== rowVersion) throw new StaleVersionError(rowVersion, row.rowVersion);
    if (!backChargeAllows(change.step, row.status as BackChargeStatus)) throw stepNotAllowed();
    const values = await change.values(tx, row);
    await this.storing(() =>
      tx
        .update(backCharge)
        .set({ ...values, updatedAt: this.deps.clock.now() })
        .where(eq(backCharge.id, id)),
    );
    await this.note(tx, caller, change.action, id);
    return this.detail(caller, await this.visible(tx, caller, id));
  }

  /** `404` unless the caller's company employs the subcontract the charge hangs on. */
  private async visible(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    id: string,
  ): Promise<BackChargeRow> {
    const [row] = await tx.select().from(backCharge).where(eq(backCharge.id, id));
    if (row === undefined) throw subcontractNotFound();
    await ownSubcontract(tx, caller, row.contractId);
    return row;
  }

  private detail(caller: SubcontractCaller, row: BackChargeRow): BackChargeDetail {
    const status = row.status as BackChargeStatus;
    const can = (step: BackChargeStep, permission: Permission) =>
      backChargeAllows(step, status) && this.deps.decisions.may(caller, permission);
    return {
      ...summaryOf(row),
      contractId: row.contractId,
      evidence: row.evidence,
      costedBasis: row.costedBasis,
      raisedAt: row.createdAt.toISOString(),
      notifiedOn: row.notifiedOn,
      answeredOn: row.answeredOn,
      answerNote: row.answerNote,
      withdrawnReason: row.withdrawnReason,
      rowVersion: row.rowVersion,
      canChange: can('change', 'back_charge:edit'),
      canNotify: can('notify', 'back_charge:edit'),
      canAnswer: can('answer', 'back_charge:approve'),
      canWithdraw: can('withdraw', 'back_charge:close'),
    };
  }

  private today(): string {
    return dubaiDateOf(this.deps.clock.now());
  }

  private async storing(write: () => PromiseLike<unknown>): Promise<void> {
    try {
      await write();
    } catch (error) {
      throw redactedMoneyError(error);
    }
  }

  private async note(
    tx: TenantTransaction,
    caller: SubcontractCaller,
    action: string,
    id: string,
  ): Promise<void> {
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: caller.principal.userId,
      action: `back_charge.${action}`,
      recordType: 'back_charge',
      recordId: id,
      after: { projectId: caller.projectId, participantId: caller.participantId },
    });
  }
}
