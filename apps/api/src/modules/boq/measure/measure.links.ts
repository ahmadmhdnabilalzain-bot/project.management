/** Which item of a bill a measurement feeds. An item keeps its lineage across revisions. */
import type { BoqMeasurement, CreateBoqMeasurement } from '@pm/contracts';
import type { TenantTransaction } from '../../../platform/database/tenant-transaction.js';
import type { BoqCaller } from '../boq.access.js';
import { boqItemNotFound } from '../boq.errors.js';
import * as bills from '../boq.repository.js';
import type { BoqService } from '../boq.service.js';
import type { StoredMeasurement } from './measure.repository.js';

export type Link =
  { billId: string; itemLineageId: string } | { billId: null; itemLineageId: null };

/**
 * The item a measurement is to feed: one of the draft of the company's own bill. A link that stays
 * as it was is kept whatever has since become of the bill.
 */
export async function linkTo(
  tx: TenantTransaction,
  boq: Pick<BoqService, 'read'>,
  caller: BoqCaller,
  wanted: CreateBoqMeasurement['link'],
  stored?: StoredMeasurement,
): Promise<Link> {
  if (wanted === null) return { billId: null, itemLineageId: null };
  const { bill, revision } = await boq.read(tx, caller, wanted.billId, 'boq:view');
  const item = await bills.findItem(tx, revision.id, wanted.itemId);
  if (item === undefined) throw boqItemNotFound();
  const link = { billId: bill.id, itemLineageId: item.lineageId };
  if (stored?.billId !== link.billId || stored.itemLineageId !== link.itemLineageId) {
    await boq.read(tx, caller, wanted.billId, 'boq:edit');
  }
  return link;
}

/** For each row the item it feeds, as the latest revision of its bill has it. */
export async function linkedItems(
  tx: TenantTransaction,
  boq: Pick<BoqService, 'read'>,
  caller: BoqCaller,
  rows: readonly StoredMeasurement[],
): Promise<(row: StoredMeasurement) => BoqMeasurement['item']> {
  const found = new Map<string, BoqMeasurement['item']>();
  for (const billId of new Set(rows.flatMap((row) => row.billId ?? []))) {
    const { revision } = await boq.read(tx, caller, billId, 'boq:view');
    for (const item of await bills.allItems(tx, revision.id)) {
      found.set(`${billId}/${item.lineageId}`, { billId, itemId: item.id, itemNo: item.itemNo });
    }
  }
  return (row) => found.get(`${row.billId ?? ''}/${row.itemLineageId ?? ''}`) ?? null;
}
