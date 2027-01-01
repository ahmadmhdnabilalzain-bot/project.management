import { describe, expect, it } from 'vitest';
import {
  type ConstraintSlots,
  isAllowedConstraints,
  limitsOf,
  NO_CONSTRAINTS,
  slotsOf,
} from './constraints.js';

const D1 = '2027-03-01';
const D2 = '2027-04-01';

const slots = (more: Partial<ConstraintSlots>): ConstraintSlots => ({ ...NO_CONSTRAINTS, ...more });

describe('the two constraint slots of an activity (design programme.md §3.6)', () => {
  it.each([
    ['nothing', {}],
    ['one bound', { constraintType: 'startNoLaterThan', constraintDate: D1 }],
    ['an "on" alone', { constraintType: 'finishOn', constraintDate: D1 }],
    [
      'start after and finish before',
      {
        constraintType: 'startNoEarlierThan',
        constraintDate: D1,
        constraint2Type: 'finishNoLaterThan',
        constraint2Date: D2,
      },
    ],
    [
      'the same pair the other way round',
      {
        constraintType: 'startNoLaterThan',
        constraintDate: D2,
        constraint2Type: 'finishNoEarlierThan',
        constraint2Date: D1,
      },
    ],
  ] as const)('allows %s', (_name, given) => {
    expect(isAllowedConstraints(slots(given))).toBe(true);
  });

  it.each([
    ['a type without its date', { constraintType: 'startOn' }],
    ['a date without its type', { constraintDate: D1 }],
    ['a secondary alone', { constraint2Type: 'startNoLaterThan', constraint2Date: D1 }],
    [
      'a secondary beside an "on"',
      {
        constraintType: 'startOn',
        constraintDate: D1,
        constraint2Type: 'finishNoLaterThan',
        constraint2Date: D2,
      },
    ],
    [
      'an "on" as the secondary',
      {
        constraintType: 'startNoEarlierThan',
        constraintDate: D1,
        constraint2Type: 'finishOn',
        constraint2Date: D2,
      },
    ],
    [
      'two "no earlier"',
      {
        constraintType: 'startNoEarlierThan',
        constraintDate: D1,
        constraint2Type: 'finishNoEarlierThan',
        constraint2Date: D2,
      },
    ],
    [
      'the same bound twice',
      {
        constraintType: 'startNoLaterThan',
        constraintDate: D1,
        constraint2Type: 'startNoLaterThan',
        constraint2Date: D2,
      },
    ],
  ] as const)('refuses %s', (_name, given) => {
    expect(isAllowedConstraints(slots(given))).toBe(false);
  });

  it('gives the calculation the limits of both slots, "on" being two', () => {
    expect(limitsOf(slots({ constraintType: 'startOn', constraintDate: D1 }))).toEqual({
      startNoEarlierThan: D1,
      startNoLaterThan: D1,
      finishNoEarlierThan: null,
      finishNoLaterThan: null,
    });
    const pair = slots({
      constraintType: 'finishNoLaterThan',
      constraintDate: D2,
      constraint2Type: 'startNoEarlierThan',
      constraint2Date: D1,
    });
    expect(limitsOf(pair)).toMatchObject({ startNoEarlierThan: D1, finishNoLaterThan: D2 });
  });

  const NONE = limitsOf(NO_CONSTRAINTS);

  it('turns the limits of a file into slots', () => {
    const on = slotsOf({ ...NONE, finishNoEarlierThan: D1, finishNoLaterThan: D1 });
    expect(on).toEqual({
      slots: slots({ constraintType: 'finishOn', constraintDate: D1 }),
      dropped: false,
    });
    const pair = slotsOf({ ...NONE, startNoEarlierThan: D1, finishNoLaterThan: D2 });
    expect(pair).toEqual({
      slots: slots({
        constraintType: 'startNoEarlierThan',
        constraintDate: D1,
        constraint2Type: 'finishNoLaterThan',
        constraint2Date: D2,
      }),
      dropped: false,
    });
  });

  it('says when two slots cannot hold what a file states, and keeps what it can', () => {
    const twoEarly = slotsOf({ ...NONE, startNoEarlierThan: D1, finishNoEarlierThan: D2 });
    expect(twoEarly).toEqual({
      slots: slots({ constraintType: 'startNoEarlierThan', constraintDate: D1 }),
      dropped: true,
    });
  });
});
