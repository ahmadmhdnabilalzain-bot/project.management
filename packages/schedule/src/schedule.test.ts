import { describe, expect, it } from 'vitest';
import { schedule } from './schedule.js';
import type { ActivityInput, LinkInput, LinkType, ScheduleInput } from './types.js';

// 2027-01-04 is a Monday. "Five day" rests Saturday and Sunday, "six day" Sunday only.
const FIVE = { id: 'five', weekdaysOff: [6, 7], holidays: [] };
const SIX = { id: 'six', weekdaysOff: [7], holidays: [] };

const task = (id: string, duration: number, more: Partial<ActivityInput> = {}): ActivityInput => ({
  id,
  kind: 'task',
  duration,
  calendarId: 'five',
  ...more,
});

const link = (from: string, to: string, type: LinkType = 'FS', lag = 0): LinkInput => ({
  predecessorId: from,
  successorId: to,
  type,
  lag,
});

const input = (
  activities: ActivityInput[],
  links: LinkInput[] = [],
  more: Partial<ScheduleInput> = {},
): ScheduleInput => ({
  projectStart: '2027-01-04',
  calendars: [FIVE, SIX],
  activities,
  links,
  ...more,
});

const run = (value: ScheduleInput) => {
  const result = schedule(value);
  const of = (id: string) => {
    const found = result.activities.get(id);
    if (found === undefined) throw new Error(`no ${id}`);
    return found;
  };
  const early = (id: string) => [of(id).earlyStart, of(id).earlyFinish];
  const late = (id: string) => [of(id).lateStart, of(id).lateFinish];
  return { result, of, early, late };
};

const DIAMOND = [task('A', 3), task('B', 5), task('C', 2), task('D', 4)];
const DIAMOND_LINKS = [link('A', 'B'), link('A', 'C'), link('B', 'D'), link('C', 'D')];

describe('a network worked out by hand', () => {
  const { result, of, early, late } = run(input(DIAMOND, DIAMOND_LINKS));

  it('gives the early dates', () => {
    expect(early('A')).toEqual(['2027-01-04', '2027-01-06']);
    expect(early('B')).toEqual(['2027-01-07', '2027-01-13']);
    expect(early('C')).toEqual(['2027-01-07', '2027-01-08']);
    expect(early('D')).toEqual(['2027-01-14', '2027-01-19']);
    expect(result.projectFinish).toBe('2027-01-19');
  });

  it('gives the late dates, the float and the critical path', () => {
    expect(late('C')).toEqual(['2027-01-12', '2027-01-13']);
    expect(['A', 'B', 'C', 'D'].map((id) => of(id).totalFloat)).toEqual([0, 0, 3, 0]);
    expect(['A', 'B', 'C', 'D'].map((id) => of(id).freeFloat)).toEqual([0, 0, 3, 0]);
    expect(['A', 'B', 'C', 'D'].map((id) => of(id).critical)).toEqual([true, true, false, true]);
  });
});

describe('the four link types and their lags', () => {
  const pair = (type: LinkType, lag: number) =>
    run(input([task('A', 5), task('B', 3)], [link('A', 'B', type, lag)])).early('B');

  it.each([
    ['FS', 0, '2027-01-11', '2027-01-13'],
    ['FS', 2, '2027-01-13', '2027-01-15'],
    ['FS', -1, '2027-01-08', '2027-01-12'],
    ['SS', 0, '2027-01-04', '2027-01-06'],
    ['SS', 2, '2027-01-06', '2027-01-08'],
    ['FF', 0, '2027-01-06', '2027-01-08'],
    ['FF', 1, '2027-01-07', '2027-01-11'],
    ['SF', 6, '2027-01-07', '2027-01-11'],
    // The link asks for an earlier date than the project start: the start holds.
    ['SF', 0, '2027-01-04', '2027-01-06'],
  ] as const)('%s with lag %i', (type, lag, start, finish) => {
    expect(pair(type, lag)).toEqual([start, finish]);
  });

  it('counts the lag on the calendar the project chose', () => {
    const activities = [task('A', 5, { calendarId: 'six' }), task('B', 1)];
    const links = [link('A', 'B', 'FS', 1)];
    // A ends Friday the 8th. One six-day lag day is Saturday, one five-day lag day is Monday.
    expect(run(input(activities, links)).early('B')[0]).toBe('2027-01-11');
    expect(run(input(activities, links, { lagCalendar: 'successor' })).early('B')[0]).toBe(
      '2027-01-12',
    );
  });
});

describe('calendars', () => {
  it('skips holidays and works the extra days', () => {
    const held = { id: 'five', weekdaysOff: [6, 7], holidays: ['2027-01-06'] };
    const worked = { ...held, extraWorkingDays: ['2027-01-09'] };
    const three = input([task('A', 3)], [], { calendars: [held] });
    expect(run(three).early('A')).toEqual(['2027-01-04', '2027-01-07']);
    const five = input([task('A', 5)], [], { calendars: [worked] });
    expect(run(five).early('A')).toEqual(['2027-01-04', '2027-01-09']);
  });

  it('starts the successor on its own next working day', () => {
    const { early } = run(
      input([task('A', 6, { calendarId: 'six' }), task('B', 1)], [link('A', 'B')]),
    );
    expect(early('A')).toEqual(['2027-01-04', '2027-01-09']);
    expect(early('B')).toEqual(['2027-01-11', '2027-01-11']);
  });

  it('never finishes a successor before its FF predecessor', () => {
    const { early, of } = run(
      input([task('A', 6, { calendarId: 'six' }), task('B', 2)], [link('A', 'B', 'FF')]),
    );
    expect(early('B')).toEqual(['2027-01-08', '2027-01-11']);
    expect([of('A').totalFloat, of('A').freeFloat]).toEqual([1, 1]);
  });
});

describe('milestones', () => {
  const { early, of } = run(
    input(
      [
        task('A', 2),
        { id: 'go', kind: 'start_milestone', duration: 0, calendarId: 'five' },
        task('B', 1),
        { id: 'done', kind: 'finish_milestone', duration: 0, calendarId: 'five' },
      ],
      [link('A', 'go'), link('go', 'B'), link('A', 'done')],
    ),
  );

  it('dates a start milestone on the next morning and loses no day after it', () => {
    expect(early('go')).toEqual(['2027-01-06', '2027-01-06']);
    expect(early('B')).toEqual(['2027-01-06', '2027-01-06']);
  });

  it('dates a finish milestone on the evening of its predecessor', () => {
    expect(early('done')).toEqual(['2027-01-05', '2027-01-05']);
    expect(of('done').totalFloat).toBe(1);
  });
});

describe('dates that cannot be met', () => {
  it('gives negative float against a must finish by date', () => {
    const { of } = run(input(DIAMOND, DIAMOND_LINKS, { mustFinishBy: '2027-01-15' }));
    expect([of('A').totalFloat, of('C').totalFloat, of('D').totalFloat]).toEqual([-2, 1, -2]);
    expect(of('A').critical).toBe(true);
  });

  it('holds an activity back by "no earlier than" and moves the float', () => {
    const constrained = DIAMOND.map((a) =>
      a.id === 'C' ? task('C', 2, { startNoEarlierThan: '2027-01-12' }) : a,
    );
    const { early, of } = run(input(constrained, DIAMOND_LINKS));
    expect(early('C')).toEqual(['2027-01-12', '2027-01-13']);
    expect([of('C').totalFloat, of('A').freeFloat]).toEqual([0, 0]);
  });

  it('does not break the logic for "no later than": the float turns negative', () => {
    const constrained = DIAMOND.map((a) =>
      a.id === 'B' ? task('B', 5, { finishNoLaterThan: '2027-01-12' }) : a,
    );
    const { early, of } = run(input(constrained, DIAMOND_LINKS));
    expect(early('B')).toEqual(['2027-01-07', '2027-01-13']);
    expect([of('A').totalFloat, of('B').totalFloat]).toEqual([-1, -1]);
  });

  it('reads finish no earlier than and start no later than', () => {
    const { early, of } = run(
      input([
        task('A', 2, { finishNoEarlierThan: '2027-01-12' }),
        task('B', 2, { startNoLaterThan: '2027-01-04' }),
      ]),
    );
    expect(early('A')).toEqual(['2027-01-11', '2027-01-12']);
    expect(of('B').totalFloat).toBe(0);
  });
});

describe('progress up to the data date', () => {
  const activities = [
    task('A', 3, { actualStart: '2027-01-04', actualFinish: '2027-01-06' }),
    task('B', 5, { actualStart: '2027-01-07', remainingDuration: 4 }),
    task('C', 2),
    task('D', 4),
  ];
  const { early, late, of, result } = run(
    input(activities, DIAMOND_LINKS, { dataDate: '2027-01-11' }),
  );

  it('keeps the actual dates and plans the rest from the data date', () => {
    expect(early('A')).toEqual(['2027-01-04', '2027-01-06']);
    expect(early('B')).toEqual(['2027-01-07', '2027-01-14']);
    expect(early('C')).toEqual(['2027-01-11', '2027-01-12']);
    expect(early('D')).toEqual(['2027-01-15', '2027-01-20']);
    expect(result.projectFinish).toBe('2027-01-20');
  });

  it('gives a finished activity no float', () => {
    expect([of('A').totalFloat, of('A').freeFloat, of('A').status]).toEqual([null, null, 'done']);
    expect(late('A')).toEqual([null, null]);
    expect([of('B').status, of('B').totalFloat, of('C').totalFloat]).toEqual(['started', 0, 2]);
  });

  it('delays the remaining work of a started activity by an open predecessor', () => {
    const open = run(
      input(
        [task('A', 3), task('B', 5, { actualStart: '2027-01-05', remainingDuration: 2 })],
        [link('A', 'B')],
        { dataDate: '2027-01-11' },
      ),
    );
    expect(open.early('A')).toEqual(['2027-01-11', '2027-01-13']);
    expect(open.early('B')).toEqual(['2027-01-05', '2027-01-15']);
  });

  it('ignores a start link into an activity that has started', () => {
    const open = run(
      input(
        [task('A', 3), task('B', 5, { actualStart: '2027-01-05', remainingDuration: 2 })],
        [link('A', 'B', 'SS', 10)],
        { dataDate: '2027-01-11' },
      ),
    );
    expect(open.early('B')[1]).toBe('2027-01-12');
  });

  it('no longer reads a start constraint once the work has started', () => {
    const open = run(
      input(
        [
          task('A', 3, {
            actualStart: '2027-01-05',
            remainingDuration: 1,
            startNoEarlierThan: '2027-01-20',
          }),
        ],
        [],
        { dataDate: '2027-01-11' },
      ),
    );
    expect(open.early('A')).toEqual(['2027-01-05', '2027-01-11']);
  });

  it('counts a start lag from the actual start of the predecessor', () => {
    const open = run(
      input(
        [task('A', 9, { actualStart: '2027-01-05', remainingDuration: 2 }), task('B', 1)],
        [link('A', 'B', 'SS', 6)],
        { dataDate: '2027-01-11' },
      ),
    );
    expect(open.early('B')[0]).toBe('2027-01-13');
    expect([open.of('A').totalFloat, open.of('A').freeFloat]).toEqual([1, 1]);
  });

  it('keeps a reached milestone on its date', () => {
    const reached = run(
      input(
        [
          {
            id: 'go',
            kind: 'start_milestone',
            duration: 0,
            calendarId: 'five',
            actualStart: '2027-01-05',
          },
          task('B', 1),
        ],
        [link('go', 'B')],
        { dataDate: '2027-01-11' },
      ),
    );
    expect(reached.early('go')).toEqual(['2027-01-05', '2027-01-05']);
    expect(reached.early('B')[0]).toBe('2027-01-11');
  });
});

describe('links and constraints that no longer hold anything', () => {
  const dataDate = '2027-01-11';

  it('takes no float from an open activity for a successor that has finished', () => {
    const done = { actualStart: '2027-01-04', actualFinish: '2027-01-05' };
    const { of } = run(
      input([task('A', 2), task('B', 2, done), task('C', 5)], [link('A', 'B')], { dataDate }),
    );
    expect([of('A').totalFloat, of('A').freeFloat]).toEqual([3, 3]);
  });

  it('ignores a latest start once the work has started', () => {
    const { of } = run(
      input(
        [
          task('A', 3, {
            actualStart: '2027-01-05',
            remainingDuration: 2,
            startNoLaterThan: '2027-01-04',
          }),
        ],
        [],
        { dataDate },
      ),
    );
    expect(of('A').totalFloat).toBe(0);
  });

  it('schedules a long lead although early days would count back past the calendar', () => {
    // B may start on the first day of the calendar at the latest, so A's latest finish is some
    // 7,000 working days later: the search has to pass days from which the lead cannot be counted.
    const { of } = run(
      input(
        [task('A', 2), task('B', 1, { startNoLaterThan: '2000-01-03' })],
        [link('A', 'B', 'FS', -7000)],
      ),
    );
    expect(of('A').lateFinish).toBe('2026-10-30');
    expect(of('A').totalFloat).toBeLessThan(0);
  });

  it('refuses to count days on an activity that is not in the programme', () => {
    const { result } = run(input([task('A', 1)]));
    expect(() => result.addWorkingDays('Z', '2027-01-04', 1)).toThrow('SCHEDULE_INPUT_INVALID');
  });

  it('says what an actual without a data date lacks', () => {
    expect(() => run(input([task('A', 1, { actualStart: '2027-01-04' })]))).toThrow(
      'needs a data date',
    );
  });
});
