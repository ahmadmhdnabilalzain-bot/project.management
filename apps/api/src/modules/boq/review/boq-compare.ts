/**
 * What changed in the items between two revisions of a bill. An item is followed by its lineage,
 * so a new number or wording is a change and not one item gone and another come. No prices.
 */
import type { BoqItemChange } from '@pm/contracts';
import type { StoredItem } from '../boq.repository.js';
import { itemView } from '../boq.views.js';

const COMPARED = ['itemNo', 'descriptionEn', 'descriptionAr', 'unit', 'quantity', 'kind'] as const;

export function compareItems(
  before: readonly StoredItem[],
  after: readonly StoredItem[],
): BoqItemChange[] {
  const old = new Map(before.map((item) => [item.lineageId, itemView(item)]));
  const changes: BoqItemChange[] = [];
  for (const item of after) {
    const now = itemView(item);
    const was = old.get(item.lineageId);
    old.delete(item.lineageId);
    if (was === undefined) changes.push({ change: 'added', before: null, after: now });
    else if (COMPARED.some((field) => was[field] !== now[field])) {
      changes.push({ change: 'changed', before: was, after: now });
    }
  }
  for (const was of old.values()) changes.push({ change: 'removed', before: was, after: null });
  return changes;
}
