import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { changeOf, errorsOf, predecessorsOf, secondaryTypesOf, valuesOf } from './activity-form';

const defaults = { wbsNodeId: 'n', calendarId: 'c' };
const empty = valuesOf(undefined, defaults);
const filled = { ...empty, code: 'A10', nameEn: 'Piling' };

const programme = {
  links: [
    { predecessorId: 'x', successorId: 'a', type: 'FS', lagDays: 2 },
    { predecessorId: 'y', successorId: 'a', type: 'SS', lagDays: 0 },
    { predecessorId: 'a', successorId: 'z', type: 'FS', lagDays: 0 },
  ],
} as unknown as Programme;

describe('the activity form', () => {
  it('asks for a code, a name and at least one day of a task', () => {
    expect(errorsOf({ ...empty, durationDays: '0' })).toEqual({
      code: 'required',
      nameEn: 'required',
      durationDays: 'number',
    });
    expect(errorsOf({ ...filled, code: 'A 10' })).toEqual({ code: 'code' });
    expect(errorsOf({ ...filled, kind: 'start_milestone', durationDays: '0' })).toEqual({});
  });

  it('sends a milestone without duration and an empty field as nothing', () => {
    const change = changeOf(programme, 'new', { ...filled, kind: 'finish_milestone' }, []);
    expect(change.upsertActivities?.[0]).toMatchObject({
      id: 'new',
      durationDays: 0,
      nameAr: null,
      remainingDays: null,
      actualStart: null,
    });
    expect(change).not.toHaveProperty('upsertLinks');
    expect(change).not.toHaveProperty('removeLinks');
  });

  it('removes only the predecessor links that were taken out', () => {
    const existing = { id: 'a', responsibleOrgId: 'org' } as ProgrammeActivity;
    const [first] = predecessorsOf(programme, 'a');
    if (first === undefined) throw new Error('No predecessor.');
    const kept = { ...filled, responsibleOrgId: valuesOf(existing, defaults).responsibleOrgId };
    const change = changeOf(programme, 'a', kept, [
      { ...first, lagDays: '-1' },
      { predecessorId: '', type: 'FS', lagDays: '0' },
    ]);
    expect(change.upsertLinks).toEqual([
      { predecessorId: 'x', successorId: 'a', type: 'FS', lagDays: -1 },
    ]);
    expect(change.removeLinks).toEqual([{ predecessorId: 'y', successorId: 'a', type: 'SS' }]);
    expect(change.upsertActivities?.[0]?.responsibleOrgId).toBe('org');
  });
});

describe('the two date limits', () => {
  const sent = (limits: Partial<typeof filled>) =>
    changeOf(programme, 'new', { ...filled, ...limits }, []).upsertActivities?.[0];
  const first = { constraintType: 'startNoEarlierThan', constraintDate: '2027-01-05' };
  const second = { constraint2Type: 'finishNoLaterThan', constraint2Date: '2027-02-01' };

  it('are sent as chosen, and as nothing when not chosen', () => {
    expect(sent({ ...first, ...second })).toMatchObject({ ...first, ...second });
    expect(sent({ constraintDate: '2027-01-05' })).toMatchObject({
      constraintType: null,
      constraintDate: null,
      constraint2Type: null,
      constraint2Date: null,
    });
  });

  it('offer as second only what can stand beside the first', () => {
    expect(secondaryTypesOf('')).toEqual([]);
    expect(secondaryTypesOf('startOn')).toEqual([]);
    expect(secondaryTypesOf('startNoEarlierThan')).toEqual([
      'startNoLaterThan',
      'finishNoLaterThan',
    ]);
  });

  it('leave out a second one that the first no longer allows', () => {
    expect(sent({ ...first, ...second, constraintType: 'finishOn' })).toMatchObject({
      constraintType: 'finishOn',
      constraint2Type: null,
      constraint2Date: null,
    });
  });

  it('need a date each', () => {
    expect(
      errorsOf({
        ...filled,
        constraintType: 'startNoEarlierThan',
        constraint2Type: 'finishNoLaterThan',
      }),
    ).toEqual({ constraintDate: 'required', constraint2Date: 'required' });
  });
});
