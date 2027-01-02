/**
 * Naming the material of a line that was received without one (design DR-6). It is named once:
 * stock is kept under the material, so a later change would move goods that may be issued.
 */
import type { LineMaterialRequest } from '@pm/contracts';
import type { AuditWriter } from '../../platform/audit/audit-writer.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { ApprovedMaterialSource } from '../../platform/materials/approved-materials.js';
import type { DeliveryCaller } from './delivery.access.js';
import { deliveryReferenceInvalid, lineMaterialSet, lineNotReceived } from './delivery.errors.js';
import { DELIVERY_RECORD_TYPE, type DeliveryRepository } from './delivery.repository.js';
import type { DeliveryChange, DeliveryService } from './delivery.service.js';
import type { StockKeeper } from './stock-keeper.js';

export interface LineMaterialDependencies {
  readonly deliveries: Pick<DeliveryService, 'changeable' | 'touch'>;
  readonly repository: Pick<DeliveryRepository, 'findLine' | 'updateLine'>;
  readonly materials: Pick<ApprovedMaterialSource, 'pickable'>;
  readonly keeper: Pick<StockKeeper, 'balanceOf' | 'move'>;
  readonly audit: Pick<AuditWriter, 'record'>;
}

/** A line whose inspection is still open is left alone: its material is what is being checked. */
const NAMEABLE: ReadonlySet<string> = new Set(['received', 'inspected_unlinked', 'quarantined']);

export class LineMaterialService {
  constructor(private readonly deps: LineMaterialDependencies) {}

  async name(
    tx: TenantTransaction,
    caller: DeliveryCaller,
    change: DeliveryChange & { readonly lineId: string },
    { materialSubmittalId }: LineMaterialRequest,
  ): Promise<void> {
    const row = await this.deps.deliveries.changeable(tx, caller, change.id, change);
    const line = await this.deps.repository.findLine(tx, row.id, change.lineId);
    if (line === null) throw deliveryReferenceInvalid('lineId');
    if (line.materialSubmittalId !== null) throw lineMaterialSet();
    if (!NAMEABLE.has(line.state)) throw lineNotReceived();
    const { principal, projectId } = caller;
    const offered = await this.deps.materials.pickable(tx, principal, projectId);
    if (!offered.some((one) => one.id === materialSubmittalId)) {
      throw deliveryReferenceInvalid('materialSubmittalId');
    }

    // Opened for every line, as at receipt: a unit that does not match is refused now, and not
    // later on the consultant who approves the goods.
    const balance = await this.deps.keeper.balanceOf(tx, row, { ...line, materialSubmittalId });
    // The inspection already passed these goods, so naming them takes them into stock.
    const isPassed = line.state === 'inspected_unlinked';
    await this.deps.repository.updateLine(tx, line.id, {
      materialSubmittalId,
      ...(isPassed ? { state: 'accepted' } : {}),
    });
    const actor = { userId: principal.userId, organisationId: principal.orgId };
    if (isPassed && balance !== null && line.receivedQty !== null) {
      await this.deps.keeper.move(tx, balance, {
        type: 'receipt',
        delta: line.receivedQty,
        deliveryLineId: line.id,
        actor,
      });
    }
    await this.deps.audit.record(tx, {
      actorType: 'user',
      actorId: actor.userId,
      action: 'delivery.material_linked',
      recordType: DELIVERY_RECORD_TYPE,
      recordId: row.id,
      after: { lineId: line.id, materialSubmittalId },
    });
    await this.deps.deliveries.touch(tx, actor.userId, row);
  }
}
