import { describe, expect, it } from 'vitest';
import { addWorkingDays, countWorkingDays, createCalendar, type WorkCalendar } from './calendar.js';
import { addDays } from './dates.js';
import { type LeafPlan, plannedPpmAt, plannedPpmByNode } from './planned-curves.js';
import { growingWorkingDayIndex, indexWorkingDays } from './working-day-index.js';

const calendar = createCalendar({
  nonWorkingWeekdays: [6, 0],
  holidays: ['2026-03-04', '2026-03-20'],
});
const day = (offset: number): string => addDays('2026-03-01', offset);

/** The calendar, with the number of days it has been asked about. */
function counting(): { calendar: WorkCalendar; asked: () => number } {
  let asked = 0;
  return {
    calendar: {
      isWorkingDay: (date) => {
        asked += 1;
        return calendar.isWorkingDay(date);
      },
    },
    asked: () => asked,
  };
}

describe('indexWorkingDays', () => {
  it('counts every span of the range as the walk does', () => {
    const count = indexWorkingDays(calendar, day(0), day(30));
    for (let from = 0; from <= 30; from += 1) {
      for (let to = from - 1; to <= 30; to += 1) {
        expect(count(day(from), day(to))).toBe(countWorkingDays(calendar, day(from), day(to)));
      }
    }
  });

  it('refuses a count that leaves the range', () => {
    const count = indexWorkingDays(calendar, day(5), day(10));
    expect(() => count(day(4), day(8))).toThrow('outside the indexed range');
    expect(() => count(day(6), day(11))).toThrow('outside the indexed range');
  });
});

describe('plannedPpmByNode', () => {
  // Fifty leaves, no two with the same dates, and one with a curve of its own.
  const plans = new Map<string, LeafPlan>(
    Array.from({ length: 50 }, (_, i) => [
      `leaf-${String(i)}`,
      { kind: 'linear', plannedStart: day(i), plannedFinish: day(i * 3) },
    ]),
  );
  plans.set('curved', { kind: 'override', points: [{ date: day(0), ppm: 250_000 }] });

  it.each([-1, 0, 3, 19, 60, 146, 147, 200])(
    'matches the plan of each leaf on day %i',
    (offset) => {
      const expected = [...plans].map(([id, plan]) => [
        id,
        plannedPpmAt(plan, calendar, day(offset)),
      ]);
      expect([...plannedPpmByNode(plans, calendar, day(offset))]).toEqual(expected);
    },
  );

  it('asks the calendar about each day of the range once, however many leaves', () => {
    const steps = counting();
    plannedPpmByNode(plans, steps.calendar, day(20));
    expect(steps.asked()).toBe(148); // day 0 to day 147, the latest finish
  });

  it('needs no range when no plan is linear', () => {
    const steps = counting();
    const curved = new Map([...plans].filter(([, plan]) => plan.kind === 'override'));
    expect(plannedPpmByNode(curved, steps.calendar, day(20)).get('curved')).toBe(250_000);
    expect(steps.asked()).toBe(0);
  });
});

describe('growingWorkingDayIndex', () => {
  it('counts and steps forward as the walks do', () => {
    const index = growingWorkingDayIndex(calendar, day(0));
    for (let from = 0; from <= 30; from += 1) {
      for (let to = from - 1; to <= 40; to += 7) {
        expect(index.count(day(from), day(to))).toBe(
          countWorkingDays(calendar, day(from), day(to)),
        );
      }
      for (const steps of [0, 1, 2, 5, 23]) {
        expect(index.after(day(from), steps)).toBe(addWorkingDays(calendar, day(from), steps));
      }
    }
  });

  it('asks the calendar about each day once, however often it is used', () => {
    const { calendar: counted, asked } = counting();
    const index = growingWorkingDayIndex(counted, day(0));
    for (let use = 0; use < 500; use += 1) {
      index.count(day(0), day(100));
      index.after(day(10), 20);
    }
    expect(asked()).toBe(101);
  });

  it('refuses a date before its first day rather than count short', () => {
    const index = growingWorkingDayIndex(calendar, day(10));
    expect(() => index.count(day(9), day(20))).toThrow(/indexed range/);
    expect(() => index.after(day(8), 1)).toThrow(/indexed range/);
  });
});
