import { describe, expect, it } from 'vitest';
import {
  actionCommands,
  type ActionPosition,
  checkOutcome,
  isOverdue,
  isToCheck,
} from './action-state.js';

const open: ActionPosition = {
  status: 'open',
  dueOn: '2026-12-21',
  checkOn: '2026-12-22',
  today: '2026-12-21',
  flagged: false,
  mayReport: true,
  mayCheck: true,
  leftToAColleague: false,
};
const at = (change: Partial<ActionPosition>) => ({ ...open, ...change });

describe('an action of a meeting', () => {
  it.each([
    ['open before the check', {}, ['reportDone', 'accept', 'check']],
    ['on the day of the check', { today: '2026-12-22' }, ['reportDone', 'accept', 'flag', 'check']],
    ['flagged once', { today: '2026-12-22', flagged: true }, ['reportDone', 'accept', 'check']],
    [
      'reported done',
      { status: 'reported_done', today: '2026-12-25' },
      ['accept', 'sendBack', 'check'],
    ],
    ['sent back', { status: 'sent_back' }, ['reportDone', 'accept', 'check']],
    ['accepted', { status: 'accepted', today: '2026-12-25' }, []],
  ] as const)('%s offers its steps', (_name, change, expected) => {
    expect(actionCommands(at(change))).toEqual(expected);
  });

  it('offers nothing to a person who may neither report nor check', () => {
    expect(actionCommands(at({ mayReport: false, mayCheck: false, today: '2026-12-25' }))).toEqual(
      [],
    );
  });

  it('is_overdue_after_the_due_date_while_nobody_reported_it_done', () => {
    expect(isOverdue(at({ today: '2026-12-21' }))).toBe(false);
    expect(isOverdue(at({ today: '2026-12-22' }))).toBe(true);
    expect(isOverdue(at({ today: '2026-12-22', status: 'reported_done' }))).toBe(false);
  });

  it('is_for_the_checker_once_reported_or_once_the_day_of_the_check_has_come', () => {
    expect(isToCheck(at({ today: '2026-12-21' }))).toBe(false);
    expect(isToCheck(at({ today: '2026-12-22' }))).toBe(true);
    expect(isToCheck(at({ status: 'reported_done' }))).toBe(true);
    expect(isToCheck(at({ status: 'accepted', today: '2026-12-25' }))).toBe(false);
  });
});

describe('a company that checks its own action', () => {
  it('does_not_offer_acceptance_to_the_one_who_leaves_it_to_a_colleague', () => {
    const commands = actionCommands(at({ status: 'reported_done', leftToAColleague: true }));

    // A check may still record that it is not done; "done" is refused where the step is taken.
    expect(commands).toEqual(['sendBack', 'check']);
  });
});

describe('a recorded check', () => {
  it.each([
    ['open', false, 'done', 'accepted', false, 'accepted', true],
    ['sent_back', true, 'done', 'accepted', false, 'accepted', true],
    ['reported_done', false, 'done', 'accepted', false, 'accepted', false],
    ['reported_done', false, 'not_done', 'sent_back', true, 'sent_back', true],
    ['reported_done', false, 'partly', 'sent_back', true, 'sent_back', true],
    ['open', false, 'partly', 'open', true, 'flagged', true],
    ['sent_back', true, 'not_done', 'sent_back', true, null, true],
  ] as const)(
    'on an action %s (flagged %s) that is %s',
    (status, flagged, result, after, flaggedAfter, event, needsNote) => {
      expect(checkOutcome({ status, flagged }, result)).toEqual({
        status: after,
        flagged: flaggedAfter,
        event,
        needsNote,
      });
    },
  );
});
