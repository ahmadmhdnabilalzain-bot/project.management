/**
 * What a bill takes from the drawings: which items are measured and from where, and carrying the
 * sum of the measurements into a draft item's quantity (design section 6).
 */
import type { BoqItemInput, BoqMeasured } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import { findRevisionRefs } from '../../document-control/index.js';
import type { BoqCaller } from '../boq.access.js';
import { noteBill } from '../boq.audit.js';
import { boqItemNotFound, boqKindMismatch } from '../boq.errors.js';
import * as bills from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import * as repository from './measure.repository.js';
import { type MeasureDependencies, quantityOf, quantityOrNull } from './measure.rules.js';

export interface MeasuredDependencies extends Pick<MeasureDependencies, 'audit'> {
  readonly bills: Pick<BoqService, 'read' | 'updateItem'>;
}

export class BoqMeasuredService {
  constructor(private readonly deps: MeasuredDependencies) {}

  /** What the caller's company measured for the items of the latest revision it reads. */
  async measured(tx: TenantTransaction, caller: BoqCaller, billId: string): Promise<BoqMeasured> {
    const { revision } = await this.deps.bills.read(tx, caller, billId, 'boq:view');
    const rows = await repository.measurementsOfBill(tx, billId);
    if (rows.length === 0) return { items: [] };
    const refs = new Map(
      (await findRevisionRefs(tx, [...new Set(rows.map((row) => row.revisionId))])).map((ref) => [
        ref.revisionId,
        ref,
      ]),
    );
    const byLineage = Map.groupBy(rows, (row) => row.itemLineageId);
    const items = await bills.allItems(tx, revision.id);
    return {
      items: items.flatMap((item) => {
        const parts = byLineage.get(item.lineageId);
        if (parts === undefined) return [];
        const sources = [...new Set(parts.map((part) => part.revisionId))].flatMap((id) => {
          const ref = refs.get(id);
          return ref === undefined ? [] : [ref];
        });
        return [
          {
            itemId: item.id,
            measurements: parts.length,
            total: quantityOrNull(item.unit, parts),
            sources,
          },
        ];
      }),
    };
  }

  /** Sets a draft item's quantity to the sum of what was measured for it. */
  async carry(
    tx: TenantTransaction,
    caller: BoqCaller,
    billId: string,
    itemId: string,
    expectedRowVersion: number,
  ): Promise<{ quantity: string; rowVersion: number }> {
    const { revision } = await this.deps.bills.read(tx, caller, billId, 'boq:edit', {
      lock: true,
    });
    const item = await bills.findItem(tx, revision.id, itemId);
    if (item === undefined) throw boqItemNotFound();
    const parts = await repository.measurementsOfBill(tx, billId, item.lineageId);
    const quantity = quantityOf(item.unit, parts);
    // A sum is not measured: its quantity stays one.
    if (item.kind === 'lump_sum') throw boqKindMismatch();
    const input: BoqItemInput = {
      sectionId: item.sectionId,
      itemNo: item.itemNo,
      descriptionEn: item.descriptionEn,
      descriptionAr: item.descriptionAr,
      unit: item.unit,
      quantity,
      kind: item.kind as BoqItemInput['kind'],
    };
    // The item is changed the one way items are changed, with its price checks and its audit.
    const updated = await this.deps.bills.updateItem(
      tx,
      caller,
      billId,
      itemId,
      input,
      expectedRowVersion,
    );
    await noteBill(this.deps.audit, tx, caller, 'boq.quantity_carried', billId, {
      itemId,
      measurements: parts.length,
    });
    return { quantity: updated.quantity, rowVersion: updated.rowVersion };
  }
}
