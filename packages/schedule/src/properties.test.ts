import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { schedule } from './schedule.js';
import type { ActivityInput, LinkInput, ScheduleInput } from './types.js';

const CALENDARS = [
  { id: 'five', weekdaysOff: [6, 7], holidays: ['2027-01-13', '2027-02-02'] },
  { id: 'six', weekdaysOff: [7], holidays: [] },
  { id: 'all', weekdaysOff: [], holidays: [] },
];

/** Random networks without cycles: a link only ever runs from a lower number to a higher one. */
const networks: fc.Arbitrary<ScheduleInput> = fc
  .record({
    tasks: fc.array(
      fc.record({
        duration: fc.integer({ min: 0, max: 12 }),
        calendar: fc.constantFrom('five', 'six', 'all'),
        finishMilestone: fc.boolean(),
      }),
      { minLength: 1, maxLength: 12 },
    ),
    links: fc.array(
      fc.record({
        a: fc.nat(11),
        b: fc.nat(11),
        type: fc.constantFrom('FS' as const, 'SS' as const, 'FF' as const, 'SF' as const),
        lag: fc.integer({ min: -4, max: 6 }),
      }),
      { maxLength: 24 },
    ),
  })
  .map(({ tasks, links }) => {
    const activities = tasks.map((t, i): ActivityInput => ({
      id: String(i),
      kind: t.duration > 0 ? 'task' : t.finishMilestone ? 'finish_milestone' : 'start_milestone',
      duration: t.duration,
      calendarId: t.calendar,
    }));
    const kept = new Map<string, LinkInput>();
    for (const { a, b, type, lag } of links) {
      const [from, to] = [a % tasks.length, b % tasks.length].sort((x, y) => x - y);
      if (from === to) continue;
      kept.set(`${String(from)}-${String(to)}-${type}`, {
        predecessorId: String(from),
        successorId: String(to),
        type,
        lag,
      });
    }
    return {
      projectStart: '2027-01-04',
      calendars: CALENDARS,
      activities,
      links: [...kept.values()],
    };
  });

const earlyDates = (input: ScheduleInput) =>
  [...schedule(input).activities].map(([id, r]) => [id, r.earlyStart, r.earlyFinish] as const);

const delayed = (input: ScheduleInput, id: string, start: string): ScheduleInput => ({
  ...input,
  activities: input.activities.map((a) => (a.id === id ? { ...a, startNoEarlierThan: start } : a)),
});

// Each case is a hundred networks, each building its calendars over a hundred years of days. Under
// coverage, beside every other package on a shared CI machine, that passes the default 5 seconds.
describe('what holds for every network', { timeout: 30_000 }, () => {
  it('has float of zero or more, late not before early, and a critical activity', () => {
    fc.assert(
      fc.property(networks, (input) => {
        const results = [...schedule(input).activities.values()];
        for (const r of results) {
          expect(r.totalFloat).toBeGreaterThanOrEqual(0);
          expect(r.freeFloat).toBeGreaterThanOrEqual(0);
          expect(String(r.lateStart) >= r.earlyStart).toBe(true);
        }
        expect(results.some((r) => r.critical)).toBe(true);
      }),
    );
  });

  it('moves no other activity when one slips by its free float', () => {
    fc.assert(
      fc.property(networks, fc.nat(), (input, pick) => {
        const before = schedule(input);
        const id = String(pick % input.activities.length);
        const own = before.activities.get(id);
        if (own === undefined) throw new Error('no activity');
        const slipped = before.addWorkingDays(id, own.earlyStart, own.freeFloat ?? 0);
        const others = (rows: ReturnType<typeof earlyDates>) => rows.filter(([o]) => o !== id);
        expect(others(earlyDates(delayed(input, id, slipped)))).toEqual(others(earlyDates(input)));
      }),
    );
  });

  it('keeps the project finish when one slips to its late start', () => {
    fc.assert(
      fc.property(networks, fc.nat(), (input, pick) => {
        const before = schedule(input);
        const id = String(pick % input.activities.length);
        const late = before.activities.get(id)?.lateStart;
        if (late === null || late === undefined) throw new Error('no late start');
        expect(schedule(delayed(input, id, late)).projectFinish).toBe(before.projectFinish);
      }),
    );
  });

  it('equals the longest path when every day works and every link is finish to start', () => {
    fc.assert(
      fc.property(networks, (network) => {
        const input: ScheduleInput = {
          ...network,
          activities: network.activities.map((a) => ({
            ...a,
            kind: 'task',
            duration: a.duration + 1,
            calendarId: 'all',
          })),
          links: [
            ...new Map(
              network.links.map((l) => [
                `${l.predecessorId}-${l.successorId}`,
                { ...l, type: 'FS' as const, lag: 0 },
              ]),
            ).values(),
          ],
        };
        const longest = new Map<string, number>();
        for (const a of input.activities) {
          const into = input.links.filter((l) => l.successorId === a.id);
          const from = Math.max(0, ...into.map((l) => longest.get(l.predecessorId) ?? 0));
          longest.set(a.id, from + a.duration);
        }
        const day = (offset: number) =>
          new Date(Date.UTC(2027, 0, 4 + offset)).toISOString().slice(0, 10);
        const result = schedule(input);
        for (const a of input.activities) {
          expect(result.activities.get(a.id)?.earlyFinish).toBe(day((longest.get(a.id) ?? 0) - 1));
        }
      }),
    );
  });
});
