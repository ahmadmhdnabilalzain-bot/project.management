import { CLOSEOUT_CATEGORIES, CLOSEOUT_STATUSES } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { STANDARD_ITEMS } from './checklist.js';
import { actionsFor, isEditable, type ItemViewer, mayWriteItem } from './item-rules.js';

const PROVIDER = 'provider';
const viewer = (orgId: string, contractorSide: boolean): ItemViewer => ({
  userId: 'user',
  orgId,
  contractorSide,
  worksTakenOver: false,
  may: () => true,
});

describe('what may be done to an item', () => {
  it('lets files and fields change only before review and after a return or a reopening', () => {
    expect(CLOSEOUT_STATUSES.filter(isEditable)).toEqual(['draft', 'returned', 'reopened']);
  });

  it('lets a contractor write only what it provides, and the other side any item', () => {
    expect(mayWriteItem(viewer(PROVIDER, true), PROVIDER)).toBe(true);
    expect(mayWriteItem(viewer('rival', true), PROVIDER)).toBe(false);
    expect(mayWriteItem(viewer('consultant', false), PROVIDER)).toBe(true);
  });

  it('offers submit and attach to the provider alone', () => {
    const item = {
      status: 'draft',
      ownerOrgId: PROVIDER,
      disciplineCode: null,
      required: true,
    } as const;

    expect(actionsFor(viewer(PROVIDER, true), item)).toEqual([
      'edit',
      'attach',
      'submit',
      'set_not_applicable',
      'request_waiver',
      'request_due_date',
    ]);
    expect(actionsFor(viewer('consultant', false), item)).toEqual([
      'edit',
      'set_not_applicable',
      'request_waiver',
    ]);
    expect(actionsFor(viewer('rival', true), item)).toEqual(['set_not_applicable']);
  });

  it('offers nothing the roles do not give', () => {
    const none: ItemViewer = {
      userId: 'user',
      orgId: PROVIDER,
      contractorSide: true,
      worksTakenOver: false,
      may: () => false,
    };

    expect(
      actionsFor(none, {
        status: 'draft',
        ownerOrgId: PROVIDER,
        disciplineCode: null,
        required: true,
      }),
    ).toEqual([]);
  });

  it('offers no waiver of an optional item', () => {
    const item = {
      status: 'draft',
      ownerOrgId: PROVIDER,
      disciplineCode: null,
      required: false,
    } as const;

    expect(actionsFor(viewer(PROVIDER, true), item)).not.toContain('request_waiver');
  });

  it('offers reopening of an accepted item to nobody of the contractor’s side', () => {
    const item = {
      status: 'accepted',
      ownerOrgId: PROVIDER,
      disciplineCode: null,
      required: true,
    } as const;

    expect(actionsFor(viewer(PROVIDER, true), item)).toEqual([]);
    expect(actionsFor(viewer('consultant', false), item)).toEqual(['reopen']);
  });

  it.each(['in_review', 'waived'] as const)('offers nothing on an item %s', (status) => {
    expect(
      actionsFor(viewer(PROVIDER, true), {
        status,
        ownerOrgId: PROVIDER,
        disciplineCode: null,
        required: true,
      }),
    ).toEqual([]);
  });

  it('offers only restoring on an item that does not apply', () => {
    const item = {
      status: 'not_applicable',
      ownerOrgId: PROVIDER,
      disciplineCode: null,
      required: true,
    } as const;

    expect(actionsFor(viewer(PROVIDER, true), item)).toEqual(['restore']);
  });
});

describe('the standard list', () => {
  it('has one item for each category but "other", each named in both languages', () => {
    expect(STANDARD_ITEMS.map((item) => item.key)).toEqual(
      CLOSEOUT_CATEGORIES.filter((category) => category !== 'other'),
    );
    expect(STANDARD_ITEMS.every((item) => item.titleEn !== '' && item.titleAr !== '')).toBe(true);
  });
});

describe('after the taking over', () => {
  it('offers no return of a required item that was set not applicable', () => {
    const after = { ...viewer('employer', false), worksTakenOver: true };
    const set = {
      ownerOrgId: 'contractor',
      disciplineCode: null,
      status: 'not_applicable' as const,
    };

    expect(actionsFor(after, { ...set, required: true })).not.toContain('restore');
    expect(actionsFor(after, { ...set, required: false })).toContain('restore');
  });
});
