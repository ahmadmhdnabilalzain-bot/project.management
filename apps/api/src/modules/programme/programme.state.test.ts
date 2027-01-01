import type { ProgrammeActivityInput } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { ProgrammeError } from './programme.errors.js';
import { applyChange, calculate, type ProgrammeState } from './programme.state.js';

const CAL = '00000000-0000-4000-8000-00000000000c';
const NODE = '00000000-0000-4000-8000-00000000000d';

const activity = (id: string, code: string): ProgrammeActivityInput => ({
  id,
  wbsNodeId: NODE,
  code,
  nameEn: code,
  nameAr: null,
  kind: 'task',
  durationDays: 2,
  calendarId: CAL,
  startNoEarlierThan: null,
  startNoLaterThan: null,
  finishNoEarlierThan: null,
  finishNoLaterThan: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: null,
});

const empty: ProgrammeState = {
  settings: {
    projectStart: '2027-01-04',
    dataDate: null,
    mustFinishBy: null,
    lagCalendar: 'predecessor',
  },
  calendars: new Map([
    [
      CAL,
      {
        id: CAL,
        name: 'Site',
        weekdaysOff: [7],
        holidays: [],
        extraWorkingDays: [],
        hoursPerDay: 8,
      },
    ],
  ]),
  activities: new Map(),
  links: new Map(),
};

const filled = applyChange(empty, {
  upsertActivities: [activity('a', 'A'), activity('b', 'B')],
  upsertLinks: [{ predecessorId: 'a', successorId: 'b', type: 'FS', lagDays: 0 }],
});

const codeOf = (work: () => unknown): string => {
  try {
    work();
  } catch (error) {
    if (error instanceof ProgrammeError) return error.code;
    throw error;
  }
  throw new Error('not refused');
};

describe('a change to a programme', () => {
  it('calculates what it adds', () => {
    const { projectFinish, activities } = calculate(filled);
    expect(projectFinish).toBe('2027-01-07');
    expect(activities.map((a) => [a.code, a.earlyStart, a.critical])).toEqual([
      ['A', '2027-01-04', true],
      ['B', '2027-01-06', true],
    ]);
  });

  it('removes the links of a removed activity', () => {
    expect(applyChange(filled, { removeActivityIds: ['a'] }).links.size).toBe(0);
  });

  it('keeps the settings it was not given', () => {
    const next = applyChange(filled, { settings: { mustFinishBy: '2027-02-01' } });
    expect(next.settings).toEqual({ ...empty.settings, mustFinishBy: '2027-02-01' });
  });

  it('refuses a calendar in use, a code twice and a circle', () => {
    expect(codeOf(() => applyChange(filled, { removeCalendarIds: [CAL] }))).toBe(
      'PROGRAMME_CALENDAR_IN_USE',
    );
    expect(codeOf(() => applyChange(filled, { upsertActivities: [activity('c', 'A')] }))).toBe(
      'PROGRAMME_ACTIVITY_INVALID',
    );
    const circle = applyChange(filled, {
      upsertLinks: [{ predecessorId: 'b', successorId: 'a', type: 'FS', lagDays: 0 }],
    });
    expect(codeOf(() => calculate(circle))).toBe('PROGRAMME_CYCLE');
  });
});
