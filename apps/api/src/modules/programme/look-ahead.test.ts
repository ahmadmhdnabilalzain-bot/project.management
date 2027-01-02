import type { ProgrammeActivity, ProgrammeLink } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { lookAhead } from './look-ahead.js';

const activity = (code: string, changes: Partial<ProgrammeActivity> = {}) =>
  ({
    id: code,
    wbsNodeId: 'node',
    code,
    nameEn: code,
    nameAr: null,
    status: 'planned',
    earlyStart: '2027-02-01',
    earlyFinish: '2027-02-05',
    critical: false,
    ...changes,
  }) as ProgrammeActivity;

const link = (predecessorId: string, successorId: string, type: ProgrammeLink['type']) => ({
  predecessorId,
  successorId,
  type,
  lagDays: 0,
});

const of = (activities: ProgrammeActivity[], links: ProgrammeLink[] = []) =>
  lookAhead({
    programme: { activities, links },
    from: '2027-02-01',
    weeks: 2,
    blockers: [],
  });

const codes = (result: ReturnType<typeof of>) => result.activities.map((a) => a.code);

describe('the look-ahead window', () => {
  it('ends_the_day_before_the_same_weekday_n_weeks_on', () => {
    expect(of([]).to).toBe('2027-02-14');
  });

  it('takes_what_starts_by_the_last_day_and_nothing_later_or_finished', () => {
    const result = of([
      activity('last-day', { earlyStart: '2027-02-14', earlyFinish: '2027-02-20' }),
      activity('after', { earlyStart: '2027-02-15', earlyFinish: '2027-02-20' }),
      activity('done', { status: 'done' }),
      activity('running', {
        status: 'started',
        earlyStart: '2027-01-04',
        earlyFinish: '2027-03-01',
      }),
    ]);

    expect(codes(result)).toEqual(['running', 'last-day']);
    expect(result.activities[0]).toMatchObject({ isStarted: true, isOverdue: false });
  });

  it('marks_what_should_have_finished_before_the_window', () => {
    const result = of([activity('late', { earlyStart: '2027-01-04', earlyFinish: '2027-01-31' })]);

    expect(result.activities[0]?.isOverdue).toBe(true);
  });

  it.each([
    ['FS', 'started', true],
    ['FS', 'done', false],
    ['FF', 'started', true],
    ['SS', 'started', false],
    ['SS', 'planned', true],
    ['SF', 'planned', true],
    ['SF', 'done', false],
  ] as const)('a_%s_predecessor_that_is_%s_holds_it:_%s', (type, status, isHolding) => {
    const result = of([activity('A', { status }), activity('B')], [link('A', 'B', type)]);

    const held = result.activities.find((a) => a.code === 'B');
    expect(held?.waitingOn.map((w) => w.code)).toEqual(isHolding ? ['A'] : []);
  });

  it('puts_a_blocker_on_every_activity_of_its_node', () => {
    const blocker = { id: 'b', ref: 'BLK-1', wbsNodeId: 'node', titleEn: 'No', titleAr: null };

    const result = lookAhead({
      programme: {
        activities: [activity('A'), activity('B', { wbsNodeId: 'other' })],
        links: [],
      },
      from: '2027-02-01',
      weeks: 2,
      blockers: [blocker],
    });

    expect(result.activities.map((a) => a.blockers.map((b) => b.ref))).toEqual([['BLK-1'], []]);
  });
});

describe('what the look-ahead costs', () => {
  it('reads_each_link_a_fixed_number_of_times_whatever_the_number_of_activities', () => {
    let reads = 0;
    const activities = Array.from({ length: 200 }, (_, n) => activity(`A${n}`));
    const links = activities.slice(1).map((next, n) => {
      const counted = link(`A${n}`, next.id, 'FS');
      return Object.defineProperty(counted, 'successorId', {
        get: () => {
          reads += 1;
          return next.id;
        },
      });
    });

    const result = of(activities, links);

    expect(result.activities.find((a) => a.code === 'A7')?.waitingOn).toMatchObject([
      { code: 'A6' },
    ]);
    expect(reads).toBe(links.length);
  });
});

describe('the look-ahead of a large programme', () => {
  it('answers_in_time_with_20000_activities_40000_links_and_5000_blockers', () => {
    const activities = Array.from({ length: 20_000 }, (_, i) =>
      activity(`A${String(i)}`, { wbsNodeId: `node-${String(i % 5000)}` }),
    );
    const links = activities.flatMap((a, i) =>
      [1, 2].map((back) => link(`A${String(Math.max(0, i - back))}`, a.id, 'FS')),
    );
    const blockers = Array.from({ length: 5000 }, (_, i) => ({
      id: `B${String(i)}`,
      ref: `BLK-${String(i)}`,
      titleEn: 'Held',
      titleAr: null,
      wbsNodeId: `node-${String(i)}`,
    }));
    const started = performance.now();

    const result = lookAhead({
      programme: { activities, links },
      from: '2027-02-01',
      weeks: 2,
      blockers,
    });

    // Grouped once, it takes tens of milliseconds; searched per activity, many seconds.
    expect(performance.now() - started).toBeLessThan(2000);
    expect(result.activities).toHaveLength(20_000);
  });
});
