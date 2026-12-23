import { describe, expect, it } from 'vitest';
import { civilDate } from '../../../../platform/calendar/civil-date.js';
import { defaultWorkingCalendar } from '../../../../platform/calendar/working-calendar.js';
import { actionsFor, dueAfter, isOverdue, resumed, stateAllows } from './rfi-rules.js';

const calendar = defaultWorkingCalendar();
const all = {
  mayEdit: true,
  maySubmit: true,
  mayClose: true,
  mayRespond: true,
  mayReopen: true,
};
const at = (state: Parameters<typeof stateAllows>[1]['state'], clarificationAsked = false) => ({
  state,
  clarificationAsked,
  toBeSentAgain: false,
});

describe('the clock of a request', () => {
  it('gives the days it is sent with, and moves off a weekend', () => {
    // Thursday 1 January 2026: seven days on is a Thursday, two days on a Saturday.
    const sent = new Date('2026-01-01T06:00:00Z');

    expect(dueAfter(calendar, sent, 7)).toBe('2026-01-08');
    expect(dueAfter(calendar, sent, 2)).toBe('2026-01-05');
  });

  it('counts the day in the UAE', () => {
    expect(dueAfter(calendar, new Date('2026-01-01T21:00:00Z'), 5)).toBe('2026-01-07');
  });

  it('moves the due date by the days it stood', () => {
    const moved = resumed(calendar, {
      dueOn: civilDate('2026-01-08'),
      askedAt: new Date('2026-01-02T06:00:00Z'),
      repliedAt: new Date('2026-01-05T06:00:00Z'),
    });

    expect(moved).toEqual({ dueOn: '2026-01-12', pausedDays: 3 });
  });

  it('is late only while open and past the day', () => {
    const now = new Date('2026-01-08T10:00:00Z');

    expect(isOverdue('open', '2026-01-07', now)).toBe(true);
    expect(isOverdue('open', '2026-01-08', now)).toBe(false);
    expect(isOverdue('clarification_requested', '2026-01-07', now)).toBe(false);
    expect(isOverdue('draft', null, now)).toBe(false);
  });
});

describe('the actions of a request', () => {
  it.each([
    ['draft', ['edit', 'issue']],
    ['open', ['requestClarification', 'answer', 'void']],
    ['clarification_requested', ['reply', 'void']],
    ['answered', ['close', 'reopen']],
    ['closed', []],
    ['voided', []],
  ] as const)('in %s are %j for one who holds every right', (state, actions) => {
    expect(actionsFor(at(state), all)).toEqual(actions);
  });

  it.each([
    ['open', ['void', 'redirect']],
    ['clarification_requested', ['void', 'redirect']],
  ] as const)('in %s with the company asked gone are %j', (state, actions) => {
    expect(actionsFor({ ...at(state), toBeSentAgain: true }, all)).toEqual(actions);
  });

  it('allow one clarification', () => {
    expect(stateAllows('requestClarification', at('open', true))).toBe(false);
  });

  it('offer nothing without the right', () => {
    const none = {
      mayEdit: false,
      maySubmit: false,
      mayClose: false,
      mayRespond: false,
      mayReopen: false,
    };

    expect(actionsFor(at('open'), none)).toEqual([]);
  });
});
