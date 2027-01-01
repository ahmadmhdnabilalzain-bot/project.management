import { describe, expect, it } from 'vitest';
import { ScheduleError } from './errors.js';
import { schedule } from './schedule.js';
import type { ActivityInput, LinkInput, ScheduleInput } from './types.js';

const FIVE = { id: 'five', weekdaysOff: [6, 7], holidays: [] };
const A: ActivityInput = { id: 'A', kind: 'task', duration: 1, calendarId: 'five' };
const B: ActivityInput = { ...A, id: 'B' };
const ab: LinkInput = { predecessorId: 'A', successorId: 'B', type: 'FS', lag: 0 };
const base: ScheduleInput = {
  projectStart: '2027-01-04',
  calendars: [FIVE],
  activities: [A, B],
  links: [],
};

const refusal = (more: Partial<ScheduleInput>): ScheduleError => {
  try {
    schedule({ ...base, ...more });
  } catch (error) {
    if (error instanceof ScheduleError) return error;
    throw error;
  }
  throw new Error('not refused');
};

describe('what is refused', () => {
  it('names the activities of a cycle and no others', () => {
    const C = { ...A, id: 'C' };
    const error = refusal({
      activities: [A, B, C],
      links: [
        ab,
        { ...ab, predecessorId: 'B', successorId: 'C' },
        { ...ab, predecessorId: 'C', successorId: 'B' },
      ],
    });
    expect(error.code).toBe('SCHEDULE_CYCLE');
    expect([...error.activityIds].sort()).toEqual(['B', 'C']);
  });

  it.each([
    ['an unknown activity', { links: [{ ...ab, successorId: 'Z' }] }, 'SCHEDULE_LINK_UNKNOWN'],
    ['a link to itself', { links: [{ ...ab, successorId: 'A' }] }, 'SCHEDULE_LINK_SELF'],
    ['a link twice', { links: [ab, ab] }, 'SCHEDULE_LINK_TWICE'],
    ['a lag of half a day', { links: [{ ...ab, lag: 0.5 }] }, 'SCHEDULE_INPUT_INVALID'],
    ['an id twice', { activities: [A, A] }, 'SCHEDULE_INPUT_INVALID'],
    ['a task of no days', { activities: [{ ...A, duration: 0 }] }, 'SCHEDULE_INPUT_INVALID'],
    [
      'a milestone with a duration',
      { activities: [{ ...A, kind: 'start_milestone' as const }] },
      'SCHEDULE_INPUT_INVALID',
    ],
    ['an unknown calendar', { activities: [{ ...A, calendarId: 'x' }] }, 'SCHEDULE_INPUT_INVALID'],
    [
      'a week with no working day',
      { calendars: [{ ...FIVE, weekdaysOff: [1, 2, 3, 4, 5, 6, 7] }] },
      'SCHEDULE_CALENDAR_INVALID',
    ],
    ['a calendar id twice', { calendars: [FIVE, FIVE] }, 'SCHEDULE_CALENDAR_INVALID'],
    ['a weekday of 8', { calendars: [{ ...FIVE, weekdaysOff: [8] }] }, 'SCHEDULE_CALENDAR_INVALID'],
    ['a date that does not exist', { projectStart: '2027-02-30' }, 'SCHEDULE_INPUT_INVALID'],
    ['a date before 2000', { projectStart: '1999-12-31' }, 'SCHEDULE_OUT_OF_RANGE'],
    [
      'work past 2099',
      { projectStart: '2099-12-31', activities: [{ ...A, duration: 5 }, B] },
      'SCHEDULE_OUT_OF_RANGE',
    ],
    [
      'a start milestone reached by a finish',
      {
        dataDate: '2027-01-08',
        activities: [
          { ...A, kind: 'start_milestone' as const, duration: 0, actualFinish: '2027-01-05' },
        ],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'a finish milestone reached by a start',
      {
        dataDate: '2027-01-08',
        activities: [
          { ...A, kind: 'finish_milestone' as const, duration: 0, actualStart: '2027-01-05' },
        ],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'an actual finish after the data date',
      {
        dataDate: '2027-01-08',
        activities: [{ ...A, actualStart: '2027-01-04', actualFinish: '2027-01-11' }],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'a duration over the limit',
      { activities: [{ ...A, duration: 20_001 }] },
      'SCHEDULE_INPUT_INVALID',
    ],
    [
      'remaining days of none',
      {
        dataDate: '2027-01-08',
        activities: [{ ...A, actualStart: '2027-01-05', remainingDuration: 0 }],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'an actual without a data date',
      { activities: [{ ...A, actualStart: '2027-01-04' }] },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'a finish without a start',
      { dataDate: '2027-01-08', activities: [{ ...A, actualFinish: '2027-01-04' }] },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'a finish before the start',
      {
        dataDate: '2027-01-08',
        activities: [{ ...A, actualStart: '2027-01-05', actualFinish: '2027-01-04' }],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'an actual after the data date',
      {
        dataDate: '2027-01-08',
        activities: [{ ...A, actualStart: '2027-01-11', remainingDuration: 1 }],
      },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'a started task without remaining days',
      { dataDate: '2027-01-08', activities: [{ ...A, actualStart: '2027-01-05' }] },
      'SCHEDULE_ACTUAL_INVALID',
    ],
    [
      'remaining days without a start',
      { activities: [{ ...A, remainingDuration: 2 }] },
      'SCHEDULE_ACTUAL_INVALID',
    ],
  ] as const)('%s', (_name, more, code) => {
    expect(refusal(more as Partial<ScheduleInput>).code).toBe(code);
  });

  it('refuses more calendars than the limit', () => {
    const calendars = Array.from({ length: 201 }, (_, i) => ({
      id: String(i),
      weekdaysOff: [],
      holidays: [],
    }));
    expect(refusal({ calendars }).code).toBe('SCHEDULE_TOO_LARGE');
  });

  it('refuses more activities or links than the limits', () => {
    const many = Array.from({ length: 20_001 }, (_, i) => ({ ...A, id: String(i) }));
    expect(refusal({ activities: many }).code).toBe('SCHEDULE_TOO_LARGE');
    expect(refusal({ links: Array.from({ length: 60_001 }, () => ab) }).code).toBe(
      'SCHEDULE_TOO_LARGE',
    );
  });

  it('calculates an empty programme', () => {
    const result = schedule({ ...base, activities: [] });
    expect([result.projectFinish, result.activities.size]).toEqual([null, 0]);
  });
});
