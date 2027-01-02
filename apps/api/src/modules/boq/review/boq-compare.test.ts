import { describe, expect, it } from 'vitest';
import type { StoredItem } from '../boq.repository.js';
import { compareItems } from './boq-compare.js';

const item = (lineageId: string, extra: Partial<StoredItem> = {}): StoredItem =>
  ({
    id: `id-${lineageId}`,
    lineageId,
    sectionId: null,
    sortNo: 1,
    itemNo: lineageId,
    descriptionEn: 'Concrete',
    descriptionAr: '',
    unit: 'm³',
    quantity: '5.0000',
    kind: 'measured',
    rowVersion: 1,
    ...extra,
  }) as StoredItem;

describe('compareItems', () => {
  it('finds nothing between a revision and its copy, whatever the ids and the scale', () => {
    const copy = item('A1', { id: 'another', quantity: '5', rowVersion: 7, sortNo: 3 });
    expect(compareItems([item('A1')], [copy])).toEqual([]);
  });

  it('names what was added, removed and changed, by lineage', () => {
    const changes = compareItems(
      [item('A1'), item('A2')],
      [item('A1', { quantity: '6.5000', itemNo: 'B1' }), item('A3')],
    );

    expect(changes).toMatchObject([
      { change: 'changed', before: { itemNo: 'A1', quantity: '5' }, after: { quantity: '6.5' } },
      { change: 'added', before: null, after: { itemNo: 'A3' } },
      { change: 'removed', before: { itemNo: 'A2' }, after: null },
    ]);
  });

  it.each(['itemNo', 'descriptionEn', 'descriptionAr', 'unit', 'kind'] as const)(
    'counts a new %s as a change',
    (field) => {
      expect(compareItems([item('A1')], [item('A1', { [field]: 'other' })])).toHaveLength(1);
    },
  );
});
