/**
 * Receipt against an order (PU-7): the storekeeper says which delivery line arrived for which order
 * line. Quantities are always read from the delivery log.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { DeliveredLineSource } from '../../platform/delivery-lines/delivery-lines.js';
import type { Clock } from '../../platform/events/clock.js';
import type { OrderFlow } from './order.service.js';
import type { OrderRepository } from './order.repository.js';
import type { Buyer } from './purchasing.actor.js';
import type { LinkReceipt, UnlinkReceipt } from './purchasing.contract.js';
import { PurchasingError, refusedAsPurchasingError } from './purchasing.errors.js';
import type { ReceiptRepository } from './receipt.repository.js';
import { receiptRefusal } from './receipt.rules.js';

export class Receipts {
  constructor(
    private readonly repository: ReceiptRepository,
    private readonly orders: OrderRepository,
    private readonly delivered: DeliveredLineSource,
    private readonly flow: OrderFlow,
    private readonly clock: Clock,
  ) {}

  /** The links of an order, each with what the delivery log says of its line now. */
  async of(tx: TenantTransaction, buyer: Buyer, orderId: string) {
    const links = await this.repository.ofOrder(tx, orderId);
    const found = await this.own(
      tx,
      buyer,
      links.map((link) => link.deliveryLineId),
    );
    return links.map((link) => ({
      lineNo: link.lineNo,
      deliveryLineId: link.deliveryLineId,
      delivered: found.get(link.deliveryLineId),
    }));
  }

  async link(
    tx: TenantTransaction,
    buyer: Buyer,
    orderId: string,
    { lineNo, deliveryLineId }: LinkReceipt,
  ): Promise<void> {
    const { order, line } = await this.issuedLine(tx, orderId, lineNo);
    const delivered = (await this.own(tx, buyer, [deliveryLineId])).get(deliveryLineId);
    if (delivered === undefined) throw new PurchasingError('reference');
    const refusal = receiptRefusal(delivered, line.unit);
    if (refusal !== null) throw new PurchasingError(refusal);
    await refusedAsPurchasingError(() =>
      this.repository.insert(tx, {
        tenantId: order.tenantId,
        projectId: order.projectId,
        ownerOrgId: order.ownerOrgId,
        orderLineId: line.id,
        deliveryLineId,
        createdAt: this.clock.now(),
        createdBy: buyer.principal.userId,
      }),
    );
    await this.flow.record(tx, buyer, order, 'receipt_linked', { lineNo, deliveryLineId });
  }

  /** Takes a link made by mistake away again. */
  async unlink(
    tx: TenantTransaction,
    buyer: Buyer,
    orderId: string,
    { deliveryLineId }: UnlinkReceipt,
  ): Promise<void> {
    const order = await this.flow.current(tx, orderId);
    const link = (await this.repository.ofOrder(tx, orderId)).find(
      (one) => one.deliveryLineId === deliveryLineId,
    );
    if (link === undefined) throw new PurchasingError('notFound');
    await refusedAsPurchasingError(() =>
      this.repository.remove(tx, link.id, {
        removedBy: buyer.principal.userId,
        removedAt: this.clock.now(),
      }),
    );
    await this.flow.record(tx, buyer, order, 'receipt_unlinked', {
      lineNo: link.lineNo,
      deliveryLineId,
    });
  }

  private async issuedLine(tx: TenantTransaction, orderId: string, lineNo: number) {
    const order = await this.flow.current(tx, orderId);
    if (order.status !== 'issued') throw new PurchasingError('state');
    const line = (await this.orders.lines(tx, order.id)).find((one) => one.lineNo === lineNo);
    if (line === undefined) throw new PurchasingError('notFound');
    return { order, line };
  }

  private async own(
    tx: TenantTransaction,
    { principal, projectId }: Buyer,
    ids: readonly string[],
  ) {
    const owner = { projectId, ownerOrgId: principal.orgId };
    const found = await this.delivered.own(tx, owner, ids);
    return new Map(found.map((line) => [line.id, line]));
  }
}
