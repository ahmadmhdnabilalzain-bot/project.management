/** Stored rows as the wire shapes. None of these shapes can carry a price. */
import type { BoqAction, BoqBillSummary, BoqItem, BoqItemKind } from '@pm/contracts';
import type { BoqAccess, BoqCaller } from './boq.access.js';
import type { BillWithRevision, StoredItem } from './boq.repository.js';

export const summaryOf = (
  { bill, revision }: BillWithRevision,
  itemCount: number,
): BoqBillSummary => ({
  id: bill.id,
  title: bill.title,
  contractId: bill.contractId,
  revisionNo: revision.revisionNo,
  status: revision.status as BoqBillSummary['status'],
  itemCount,
});

export const itemView = (item: StoredItem): BoqItem => ({
  id: item.id,
  sectionId: item.sectionId,
  sortNo: item.sortNo,
  itemNo: item.itemNo,
  descriptionEn: item.descriptionEn,
  descriptionAr: item.descriptionAr,
  unit: item.unit,
  // `numeric(18,4)` arrives as "5.0000"; the wire says "5".
  quantity: item.quantity.replace(/\.?0+$/, ''),
  kind: item.kind as BoqItemKind,
  rowVersion: item.rowVersion,
});

const ACTION_PERMISSIONS = {
  edit: 'boq:edit',
  import: 'boq:edit',
  view_price: 'boq:view_price',
  edit_price: 'boq:edit_price',
} as const satisfies Record<BoqAction, string>;

export const actionsOf = (access: Pick<BoqAccess, 'may'>, caller: BoqCaller): BoqAction[] =>
  (Object.keys(ACTION_PERMISSIONS) as BoqAction[]).filter((action) =>
    access.may(caller, ACTION_PERMISSIONS[action]),
  );
