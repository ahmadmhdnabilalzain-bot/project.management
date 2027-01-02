/**
 * The material hold of an order (PU-9): a line is not issued without an approved material submittal
 * of the buying company, unless the order's approver waives it with a reason.
 */
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { MaterialSubmittalSource } from '../../platform/material-submittals/material-submittals.js';
import type { OrderFlow } from './order.service.js';
import type { OrderRepository, OrderRow } from './order.repository.js';
import type { Buyer } from './purchasing.actor.js';
import type { WaiverInput } from './purchasing.contract.js';
import { PurchasingError, refusedAsPurchasingError } from './purchasing.errors.js';
import type { Approvals } from './purchasing.mapper.js';
import { isSecondPerson, orderMaterial } from './purchasing.rules.js';

interface Named {
  readonly submittalId: string | null;
}

export class MaterialHold {
  constructor(
    private readonly materials: MaterialSubmittalSource,
    private readonly repository: OrderRepository,
    private readonly flow: OrderFlow,
    private readonly clock: Clock,
  ) {}

  approvals(
    tx: TenantTransaction,
    { principal, projectId }: Buyer,
    lines: readonly Named[],
  ): Promise<Approvals> {
    const ids = lines.flatMap((line) => (line.submittalId === null ? [] : [line.submittalId]));
    return this.materials.own(tx, { projectId, ownerOrgId: principal.orgId }, [...new Set(ids)]);
  }

  /** A line names a material submittal of the buying company or none. */
  async requireOwnMaterials(
    tx: TenantTransaction,
    buyer: Buyer,
    lines: readonly Named[],
  ): Promise<void> {
    const known = await this.approvals(tx, buyer, lines);
    if (lines.some((line) => line.submittalId !== null && !known.has(line.submittalId))) {
      throw new PurchasingError('reference');
    }
  }

  /** The code is read at the moment of issue: it may have changed since the order was approved. */
  async requireCleared(tx: TenantTransaction, buyer: Buyer, orderId: string): Promise<void> {
    const gates = await this.repository.gates(tx, [orderId]);
    if (orderMaterial(gates, await this.approvals(tx, buyer, gates)) === 'held') {
      throw new PurchasingError('materialNotApproved');
    }
  }

  /** Returns the order at its new version. */
  async waive(
    tx: TenantTransaction,
    buyer: Buyer,
    order: OrderRow,
    { lineNo, reason }: WaiverInput,
  ): Promise<OrderRow> {
    if (order.status !== 'pending') throw new PurchasingError('state');
    const { userId } = buyer.principal;
    if (!isSecondPerson(userId, order.authoredBy)) throw new PurchasingError('secondPerson');
    const line = (await this.repository.lines(tx, order.id)).find((one) => one.lineNo === lineNo);
    if (line === undefined) throw new PurchasingError('notFound');
    if (!line.needsMaterialApproval) throw new PurchasingError('state');
    const now = this.clock.now();
    // The order first: its version refuses a second writer before a line is touched.
    const changed = await this.flow.write(
      tx,
      buyer,
      order,
      'material_waived',
      { updatedBy: userId, updatedAt: now },
      { lineNo, reason },
    );
    await refusedAsPurchasingError(() =>
      this.repository.waive(
        tx,
        { orderId: order.id, lineNo },
        { waivedBy: userId, waivedAt: now, waiverReason: reason },
      ),
    );
    return changed;
  }
}
