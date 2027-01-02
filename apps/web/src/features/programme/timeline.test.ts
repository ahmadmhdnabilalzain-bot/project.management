import type { Programme, ProgrammeActivity } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { barOf, linkLines, monthTicks, spanOf } from './timeline';

const activity = (id: string, more: Partial<ProgrammeActivity> = {}): ProgrammeActivity => ({
  id,
  wbsNodeId: 'n',
  code: id,
  nameEn: id,
  nameAr: null,
  kind: 'task',
  durationDays: 2,
  calendarId: 'c',
  constraintType: null,
  constraintDate: null,
  constraint2Type: null,
  constraint2Date: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: null,
  status: 'planned',
  earlyStart: '2027-01-04',
  earlyFinish: '2027-01-05',
  lateStart: '2027-01-04',
  lateFinish: '2027-01-05',
  totalFloatDays: 0,
  freeFloatDays: 0,
  critical: true,
  ...more,
});

const programme = (activities: ProgrammeActivity[]): Programme => ({
  projectId: 'p',
  rowVersion: 1,
  projectStart: '2027-01-04',
  dataDate: null,
  mustFinishBy: null,
  lagCalendar: 'predecessor',
  isOwnCompanyView: false,
  projectFinish: null,
  calendars: [],
  activities,
  links: [],
});

describe('the time axis', () => {
  // 3 January to 7 January: one day of room before the start and after the late finish.
  const span = spanOf(programme([activity('a', { lateFinish: '2027-01-06' })]));

  it('runs from the first start to the last late finish', () => {
    expect(span.days).toBe(5);
  });

  it('draws a task over whole days, and a milestone as a point', () => {
    expect(barOf(activity('a'), span)).toEqual({ start: 20, end: 60 });
    expect(barOf(activity('m', { kind: 'start_milestone' }), span)).toEqual({ start: 20, end: 20 });
    expect(barOf(activity('m', { kind: 'finish_milestone' }), span)).toEqual({
      start: 40,
      end: 40,
    });
  });

  it('marks the months, and thins them out over years', () => {
    expect(monthTicks({ first: 20_820, days: 40 }).length).toBeGreaterThan(0);
    expect(monthTicks({ first: 20_820, days: 1500 }).length).toBeLessThanOrEqual(8);
  });

  it('names the month the axis opens in, unless the next mark would run into it', () => {
    const from = (first: string, days: number) =>
      monthTicks({ first: Date.parse(first) / 86_400_000, days }).map((tick) => tick.date);

    expect(from('2027-01-03', 46)).toEqual(['2027-01-03', '2027-02-01']);
    // Four days before February there is no room for a second name.
    expect(from('2027-01-28', 46)).toEqual(['2027-02-01', '2027-03-01']);
    expect(from('2027-02-01', 20)).toEqual(['2027-02-01']);
    expect(from('2027-01-10', 5)).toEqual(['2027-01-10']);
  });

  it.each([
    ['FS', 60, 20],
    ['SS', 20, 20],
    ['FF', 60, 60],
    ['SF', 20, 60],
  ] as const)('draws a %s link between the ends it names', (type, from, to) => {
    const lines = linkLines(
      [activity('a'), activity('b')],
      [{ predecessorId: 'a', successorId: 'b', type, lagDays: 0 }],
      span,
    );
    expect(lines.map((line) => [line.from.at, line.to.at, line.critical])).toEqual([
      [from, to, true],
    ]);
  });

  it('draws no link to an activity that is not among the rows', () => {
    const link = { predecessorId: 'a', successorId: 'z', type: 'FS' as const, lagDays: 0 };
    expect(linkLines([activity('a')], [link], span)).toEqual([]);
  });
});
