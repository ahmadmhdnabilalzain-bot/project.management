/**
 * A requisition closes by itself when its last quantity is on an issued order, and opens again when
 * such an order is cancelled (design section 4). It is a consequence of the order's step, so it is
 * written in the same transaction, in the name of whoever took that step.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { Buyer } from './purchasing.actor.js';
import type { RequisitionRepository, RequisitionRow } from './requisition.repository.js';
import type { RequisitionFlow } from './requisition.service.js';
import type { ClosedHow, RequisitionStatus } from './vocabulary.js';

export class RequisitionClosing {
  constructor(
    private readonly repository: RequisitionRepository,
    private readonly flow: RequisitionFlow,
    private readonly clock: Clock,
  ) {}

  async afterIssue(tx: TenantTransaction, buyer: Buyer, orderId: string): Promise<void> {
    for (const row of await this.repository.lockTakenBy(tx, orderId)) {
      if (row.status !== 'approved') continue;
      if (!(await this.repository.isWhollyOrdered(tx, row.id))) continue;
      await this.move(tx, buyer, row, 'closed', 'ordered');
    }
  }

  async afterCancel(tx: TenantTransaction, buyer: Buyer, orderId: string): Promise<void> {
    for (const row of await this.repository.lockTakenBy(tx, orderId)) {
      if (row.closedHow !== 'ordered') continue;
      await this.move(tx, buyer, row, 'approved', null);
    }
  }

  private async move(
    tx: TenantTransaction,
    buyer: Buyer,
    row: RequisitionRow,
    status: RequisitionStatus,
    closedHow: ClosedHow | null,
  ): Promise<void> {
    const done = status === 'closed' ? 'closed' : 'reopened';
    await this.flow.write(tx, buyer, row, done, {
      status,
      closedHow,
      updatedBy: buyer.principal.userId,
      updatedAt: this.clock.now(),
    });
  }
}
