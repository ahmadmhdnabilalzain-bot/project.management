import type { IncidentClock } from '@pm/rules';
import { describe, expect, it } from 'vitest';
import { defaultWorkingCalendar } from '../../../../platform/calendar/index.js';
import { computedDueAt, displayState, plannedNotices } from './notice.js';

const calendar = defaultWorkingCalendar();
/** A Friday, 10:00 in Dubai. */
const friday = new Date('2027-01-01T06:00:00.000Z');

describe('when a limit computes', () => {
  it('counts hours and calendar days as elapsed time, weekends included', () => {
    expect(computedDueAt(friday, { amount: 48, unit: 'hours' }, calendar)).toEqual(
      new Date('2027-01-03T06:00:00.000Z'),
    );
    expect(computedDueAt(friday, { amount: 30, unit: 'calendar_days' }, calendar)).toEqual(
      new Date('2027-01-31T06:00:00.000Z'),
    );
  });

  it('counts working days past the weekend, at the same time of day', () => {
    expect(computedDueAt(friday, { amount: 1, unit: 'working_days' }, calendar)).toEqual(
      new Date('2027-01-04T06:00:00.000Z'),
    );
  });

  it('computes no time for a unit no incident limit uses', () => {
    expect(computedDueAt(friday, { amount: 1, unit: 'years' }, calendar)).toBeNull();
  });
});

describe('what a notice shows', () => {
  const pending = {
    status: 'pending' as const,
    triggerAt: friday,
    dueAt: new Date('2027-01-03T06:00:00.000Z'),
  };

  it.each([
    ['2027-01-01T07:00:00.000Z', 'upcoming'],
    ['2027-01-02T20:00:00.000Z', 'upcoming'],
    ['2027-01-02T21:00:00.000Z', 'due_soon'],
    ['2027-01-03T06:00:00.000Z', 'due_soon'],
    ['2027-01-03T06:00:01.000Z', 'computed_deadline_passed'],
  ])('at %s a 48 hour notice is %s', (at, state) => {
    expect(displayState(pending, new Date(at))).toBe(state);
  });

  it('asks for the call when there is no written time', () => {
    expect(displayState({ ...pending, dueAt: null }, friday)).toBe('call_now');
  });

  it('keeps the answer of a person, whatever the time', () => {
    expect(displayState({ ...pending, status: 'sent' }, new Date('2030-01-01'))).toBe('sent');
    expect(displayState({ ...pending, status: 'not_required' }, friday)).toBe('not_required');
  });
});

describe('the notices of the clocks', () => {
  it('has one for the call and one for each written time, with the source and the mark', () => {
    const clock = {
      ruleKey: 'authority.clock.example',
      pack: { id: 'pack', version: '0.1.0' },
      source: { title: 'Circular', url: 'https://example.com/circular' },
      entry: {
        immediately: true,
        mark: 'unverified',
        to: ['Authority'],
        deadlines: [
          { amount: 1, unit: 'working_days' },
          { amount: 72, unit: 'hours' },
        ],
      },
    } as unknown as IncidentClock;

    const planned = plannedNotices([clock], friday, calendar);

    expect(
      planned.map((one) => [one.step, one.dueAt?.toISOString() ?? null, one.calendarConfirmed]),
    ).toEqual([
      [0, null, true],
      [1, '2027-01-04T06:00:00.000Z', false],
      [2, '2027-01-04T06:00:00.000Z', true],
    ]);
    expect(planned[0]).toMatchObject({
      sourceTitle: 'Circular',
      sourceUrl: 'https://example.com/circular',
      mark: 'unverified',
      recipients: ['Authority'],
    });
  });
});
