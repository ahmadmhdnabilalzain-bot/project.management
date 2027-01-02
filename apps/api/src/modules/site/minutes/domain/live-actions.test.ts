import { MEETING_ACTION_CHANGE_FIELDS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { changesOf, type FieldValue, reconcile } from './live-actions.js';

const live = { itemKey: 'a1', assigneeOrgId: 'do', forOrgId: null, checkOrgId: 'check' };
const line = (over: object = {}, itemKey = 'A1') => ({
  itemKey,
  action: { assignee: 'do', forCompany: null, checker: 'check', ...over },
});

describe('reconcile', () => {
  it('keeps the action of a line that asks the same companies, whatever the case of its key', () => {
    expect(reconcile([live], [line()])).toEqual({ kept: new Map([['A1', live]]), dropped: [] });
  });

  it.each([
    ['is gone', []],
    ['is no action any more', [{ itemKey: 'a1', action: null }]],
    ['asks another company', [line({ assignee: 'other' })]],
    ['is for another company without a login', [line({ forCompany: 'sub' })]],
    ['is checked by another company', [line({ checker: 'other' })]],
  ])('drops the action whose line %s', (_, items) => {
    expect(reconcile([live], items)).toEqual({ kept: new Map(), dropped: [live] });
  });
});

describe('changesOf', () => {
  const fields = (over: Partial<Record<string, FieldValue>> = {}) =>
    Object.fromEntries(
      MEETING_ACTION_CHANGE_FIELDS.map((field) => [
        field,
        over[field] ?? { value: field, shown: field },
      ]),
    ) as Record<(typeof MEETING_ACTION_CHANGE_FIELDS)[number], FieldValue>;

  it('says nothing when nothing changed', () => {
    expect(changesOf(fields(), fields())).toEqual([]);
  });

  it('shows the names of a changed person, also when both have one name', () => {
    const before = fields({ person: { value: 'u1', shown: 'Sam' } });
    const after = fields({ person: { value: 'u2', shown: 'Sam' } });

    expect(changesOf(before, after)).toEqual([{ field: 'person', from: 'Sam', to: 'Sam' }]);
  });
});
