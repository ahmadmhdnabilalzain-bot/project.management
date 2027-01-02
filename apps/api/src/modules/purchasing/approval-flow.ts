import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { Clock } from '../../platform/events/clock.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Buyer } from './purchasing.actor.js';
import { PurchasingError, refusedAsPurchasingError } from './purchasing.errors.js';
import { isSecondPerson, nextStatus } from './purchasing.rules.js';

/**
 * What the audit entry of one step also covers. The log keeps a hash of it, not the words: they
 * are read from the record (for a waiver, `purchase_order_waiver`) and proved against the entry.
 */
export interface AuditDetail {
  readonly lineNo?: number;
  readonly reason?: string;
}

/** What a requisition and an order share: a status, its authors and a version. */
export interface ApprovableRow {
  readonly id: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly authoredBy: readonly string[];
}

export interface ApprovableStore<Row extends ApprovableRow, Changes> {
  find(tx: TenantTransaction, id: string): Promise<Row | undefined>;
  update(
    tx: TenantTransaction,
    id: string,
    rowVersion: number,
    changes: Changes,
  ): Promise<Row | undefined>;
}

export interface Step {
  readonly from: readonly string[];
  readonly to: string;
}

export interface Command {
  readonly id: string;
  readonly expected: number;
  readonly step: Step;
  /** The audit verb: `submitted`, `approved` and so on. */
  readonly done: string;
  /** Why it was sent back or cancelled. */
  readonly reason?: string;
}

/**
 * The life of a record that a second person approves. One place takes a step, so a requisition and
 * an order cannot come to differ in who may approve or in what is written down.
 */
export class ApprovalFlow<Row extends ApprovableRow, Changes> {
  constructor(
    readonly recordType: 'purchase_requisition' | 'purchase_order',
    private readonly store: ApprovableStore<Row, Changes>,
    private readonly audit: AuditWriter,
    private readonly clock: Clock,
  ) {}

  /** The caller's own record at the version they read, or the refusal. */
  async current(tx: TenantTransaction, id: string, expected?: number): Promise<Row> {
    const row = await this.store.find(tx, id);
    if (row === undefined) throw new PurchasingError('notFound');
    if (expected !== undefined && row.rowVersion !== expected) {
      throw new PurchasingError('staleVersion');
    }
    return row;
  }

  async take(
    tx: TenantTransaction,
    buyer: Buyer,
    command: Command,
    check: (row: Row) => Promise<Changes | undefined> = () => Promise.resolve(undefined),
  ): Promise<Row> {
    const row = await this.current(tx, command.id, command.expected);
    const status = nextStatus(command.step, row.status);
    if (status === null) throw new PurchasingError('state');
    const { userId } = buyer.principal;
    if (command.done === 'approved' && !isSecondPerson(userId, row.authoredBy)) {
      throw new PurchasingError('secondPerson');
    }
    const more = await check(row);
    const now = this.clock.now();
    const changes = {
      status,
      updatedBy: userId,
      updatedAt: now,
      ...(command.done === 'submitted' ? { submittedBy: userId } : {}),
      ...(command.done === 'approved' ? { approvedBy: userId, approvedAt: now } : {}),
      // A draft and a cancelled record carry no approval any more.
      ...(status === 'draft' ? { approvedBy: null, approvedAt: null, submittedBy: null } : {}),
      decisionNote: command.reason ?? null,
      ...more,
    } as Changes;
    return this.write(tx, buyer, row, command.done, changes);
  }

  async write(
    tx: TenantTransaction,
    buyer: Buyer,
    row: Row,
    done: string,
    changes: Changes,
    detail?: AuditDetail,
  ): Promise<Row> {
    const changed = await refusedAsPurchasingError(() =>
      this.store.update(tx, row.id, row.rowVersion, changes),
    );
    if (changed === undefined) throw new PurchasingError('staleVersion');
    await this.record(tx, buyer, changed, done, detail);
    return changed;
  }

  /** Ids and status, and what `detail` names: never an amount or a name. */
  async record(
    tx: TenantTransaction,
    buyer: Buyer,
    row: Row,
    done: string,
    detail: AuditDetail = {},
  ): Promise<void> {
    await this.audit.record(tx, {
      actorType: 'user',
      actorId: buyer.principal.userId,
      action: `${this.recordType}.${done}`,
      recordType: this.recordType,
      recordId: row.id,
      after: { status: row.status, ownerOrgId: buyer.principal.orgId, ...detail },
    });
  }
}
