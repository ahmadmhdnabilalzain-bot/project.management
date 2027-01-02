import { describe, expect, it } from 'vitest';
import {
  buildWorkDays,
  checkAllocation,
  classifyTime,
  type ClockEvent,
  limitWarnings,
  normalMinutesFor,
  toWorkDay,
  type WorkDaySettings,
} from '../src/index.js';
import { RULES } from './rules.fixture.js';

const SETTINGS: WorkDaySettings = {
  longestShiftMinutes: 960,
  breakAfterMinutes: 300,
  unpaidBreakMinutes: 60,
};
const NO_BREAK: WorkDaySettings = { ...SETTINGS, unpaidBreakMinutes: 0 };

/** `time` is UAE wall-clock time. */
const event = (direction: 'in' | 'out', time: string, verified = true): ClockEvent => ({
  direction,
  at: `${time}:00+04:00`,
  verified,
});
const at = (hour: number, minute = 0): number => hour * 60 + minute;

describe('buildWorkDays', () => {
  it('pairs a clocked break into two stretches', () => {
    const [day] = buildWorkDays(
      [
        event('in', '2026-03-02T07:00'),
        event('out', '2026-03-02T12:00'),
        event('in', '2026-03-02T13:00'),
        event('out', '2026-03-02T16:00'),
      ],
      SETTINGS,
    );
    expect(day).toMatchObject({ date: '2026-03-02', workedMinutes: 480, marks: [] });
  });

  it('takes the unpaid break off a long stretch and says so', () => {
    const [day] = buildWorkDays(
      [event('in', '2026-03-02T07:00'), event('out', '2026-03-02T16:00')],
      SETTINGS,
    );
    expect(day).toMatchObject({ workedMinutes: 480, marks: ['break_assumed'], needsReview: false });
  });

  it('keeps a night shift on the date it started, in UAE time', () => {
    const days = buildWorkDays(
      [event('in', '2026-03-02T20:00'), event('out', '2026-03-03T04:00')],
      NO_BREAK,
    );
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({
      date: '2026-03-02',
      segments: [{ start: at(20), end: at(28) }],
    });
  });

  it.each([
    ['in_without_out', [event('in', '2026-03-02T07:00')]],
    ['out_without_in', [event('out', '2026-03-02T16:00')]],
    ['shift_too_long', [event('in', '2026-03-02T00:00'), event('out', '2026-03-02T23:00')]],
    ['unverified_event', [event('in', '2026-03-02T07:00', false)]],
  ])('counts no time and needs review: %s', (mark, events) => {
    const [day] = buildWorkDays(events, SETTINGS);
    expect(day).toMatchObject({ workedMinutes: 0, marks: [mark], needsReview: true });
  });

  it('marks the earlier day when a second in arrives without an out', () => {
    const days = buildWorkDays(
      [
        event('in', '2026-03-02T07:00'),
        event('in', '2026-03-03T07:00'),
        event('out', '2026-03-03T11:00'),
      ],
      SETTINGS,
    );
    expect(days.map(({ marks }) => marks)).toEqual([['in_without_out'], []]);
  });

  it('marks the open shift when its out is unverified and falls after midnight', () => {
    const days = buildWorkDays(
      [event('in', '2026-03-02T20:00'), event('out', '2026-03-03T02:00', false)],
      SETTINGS,
    );
    expect(days).toHaveLength(1);
    expect(days[0]?.marks).toEqual(['unverified_event', 'in_without_out']);
  });
});

describe('classifyTime', () => {
  const day = (start: number, end: number) => toWorkDay('2026-03-02', [{ start, end }]);

  it('counts time beyond the normal day as overtime', () => {
    expect(classifyTime(day(at(7), at(17)), 480, false, RULES)).toEqual({
      normalMinutes: 480,
      dayOvertimeMinutes: 120,
      nightOvertimeMinutes: 0,
    });
  });

  it('counts overtime between 22:00 and 04:00 as night overtime, across midnight', () => {
    expect(classifyTime(day(at(13), at(29)), 480, false, RULES)).toEqual({
      normalMinutes: 480,
      dayOvertimeMinutes: at(2),
      nightOvertimeMinutes: at(6),
    });
  });

  it('gives a shift worker no night uplift', () => {
    expect(classifyTime(day(at(15), at(25)), 480, true, RULES)).toMatchObject({
      dayOvertimeMinutes: 120,
      nightOvertimeMinutes: 0,
    });
  });

  it('counts the early morning of the same date as night', () => {
    expect(classifyTime(day(at(2), at(12)), 480, false, RULES)).toMatchObject({
      dayOvertimeMinutes: 120,
      nightOvertimeMinutes: 0,
    });
    expect(classifyTime(day(at(2), at(4)), 0, false, RULES).nightOvertimeMinutes).toBe(120);
  });

  it('shortens the normal day in Ramadan and never lengthens it past the law', () => {
    const ramadan = [{ from: '2026-02-18', to: '2026-03-19' }];
    expect(normalMinutesFor('2026-03-02', 480, ramadan, RULES)).toBe(360);
    expect(normalMinutesFor('2026-04-02', 600, ramadan, RULES)).toBe(480);
  });
});

describe('limitWarnings', () => {
  it('warns about a day and about three weeks of work', () => {
    const days = Array.from({ length: 21 }, (_, index) => ({
      date: `2026-03-${String(index + 1).padStart(2, '0')}`,
      workedMinutes: index === 20 ? 660 : 420,
      overtimeMinutes: index === 20 ? 180 : 0,
    }));
    expect(limitWarnings(days, RULES)).toEqual([
      { limit: 'daily_overtime', date: '2026-03-21', minutes: 180 },
      { limit: 'three_weeks', date: '2026-03-21', minutes: 9060 },
    ]);
  });
});

describe('checkAllocation', () => {
  const booking = { projectId: 'p1', locationId: null, activityCode: 'A1', minutes: 300 };

  it('shows what is left over', () => {
    expect(checkAllocation(480, [booking])).toEqual({
      allocatedMinutes: 300,
      unallocatedMinutes: 180,
    });
  });

  it.each([
    ['more than was worked', [booking, { ...booking, activityCode: 'A2' }]],
    ['the same work twice', [booking, booking]],
    ['nothing', [{ ...booking, minutes: 0 }]],
  ])('refuses %s', (_name, bookings) => {
    expect(() => checkAllocation(480, bookings)).toThrow('PAYROLL_INPUT_INVALID');
  });
});
