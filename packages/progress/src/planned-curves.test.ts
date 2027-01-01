import { describe, expect, it } from 'vitest';
import { createCalendar } from './calendar.js';
import {
  type LeafPlan,
  linearPlannedPpm,
  overrideCurvePpm,
  plannedPpmAt,
  plannedSpanOf,
} from './planned-curves.js';

const calendar = createCalendar({ nonWorkingWeekdays: [0, 6], holidays: [] });

describe('linearPlannedPpm', () => {
  // Monday 2026-03-02 to Friday 2026-03-13: ten working days.
  const at = (asOf: string): number => linearPlannedPpm(calendar, '2026-03-02', '2026-03-13', asOf);

  it('is 0 before the start and 100% from the finish on', () => {
    expect(at('2026-03-01')).toBe(0);
    expect(at('2026-03-13')).toBe(1_000_000);
    expect(at('2026-04-01')).toBe(1_000_000);
  });

  it('counts the start day and carries the value over a weekend', () => {
    expect(at('2026-03-02')).toBe(100_000);
    expect(at('2026-03-06')).toBe(500_000);
    expect(at('2026-03-07')).toBe(500_000);
    expect(at('2026-03-08')).toBe(500_000);
    expect(at('2026-03-09')).toBe(600_000);
  });

  it('rounds half up: 1 working day of 3 is 333,333 and 2 of 3 is 666,667', () => {
    const three = (asOf: string): number =>
      linearPlannedPpm(calendar, '2026-03-02', '2026-03-04', asOf);
    expect(three('2026-03-02')).toBe(333_333);
    expect(three('2026-03-03')).toBe(666_667);
  });

  it('steps at the finish when the span holds no working day', () => {
    expect(linearPlannedPpm(calendar, '2026-03-07', '2026-03-08', '2026-03-07')).toBe(0);
    expect(linearPlannedPpm(calendar, '2026-03-07', '2026-03-08', '2026-03-08')).toBe(1_000_000);
  });

  it('is complete on the day a one-day activity starts and finishes', () => {
    expect(linearPlannedPpm(calendar, '2026-03-02', '2026-03-02', '2026-03-02')).toBe(1_000_000);
  });

  it('refuses a finish before the start', () => {
    expect(() => linearPlannedPpm(calendar, '2026-03-05', '2026-03-02', '2026-03-03')).toThrow(
      /before plannedStart/u,
    );
  });
});

describe('overrideCurvePpm', () => {
  const points = [
    { date: '2026-03-10', ppm: 100_000 },
    { date: '2026-03-20', ppm: 600_000 },
    { date: '2026-03-30', ppm: 600_000 },
  ];

  it('is 0 before the first point and holds the last value after it', () => {
    expect(overrideCurvePpm(points, '2026-03-09')).toBe(0);
    expect(overrideCurvePpm(points, '2026-03-30')).toBe(600_000);
    expect(overrideCurvePpm(points, '2027-01-01')).toBe(600_000);
  });

  it('hits the points and interpolates linearly in calendar days between them', () => {
    expect(overrideCurvePpm(points, '2026-03-10')).toBe(100_000);
    expect(overrideCurvePpm(points, '2026-03-15')).toBe(350_000);
    expect(overrideCurvePpm(points, '2026-03-20')).toBe(600_000);
    expect(overrideCurvePpm(points, '2026-03-25')).toBe(600_000);
  });

  it('rounds the interpolation half up', () => {
    const two = [
      { date: '2026-03-01', ppm: 0 },
      { date: '2026-03-04', ppm: 1 },
    ];
    expect(overrideCurvePpm(two, '2026-03-02')).toBe(0);
    expect(overrideCurvePpm(two, '2026-03-03')).toBe(1);
  });

  it('refuses an empty curve, unordered dates and a falling curve', () => {
    expect(() => overrideCurvePpm([], '2026-03-01')).toThrow(/empty/u);
    expect(() => overrideCurvePpm([...points].reverse(), '2026-03-01')).toThrow(
      /strictly increase/u,
    );
    expect(() =>
      overrideCurvePpm(
        [
          { date: '2026-03-01', ppm: 5 },
          { date: '2026-03-02', ppm: 4 },
        ],
        '2026-03-01',
      ),
    ).toThrow(/not decrease/u);
    expect(() => overrideCurvePpm([{ date: '2026-03-01', ppm: 1_000_001 }], '2026-03-01')).toThrow(
      /between/u,
    );
  });
});

describe('plannedPpmAt', () => {
  it('dispatches on the kind of plan', () => {
    expect(
      plannedPpmAt(
        { kind: 'override', points: [{ date: '2026-03-02', ppm: 7 }] },
        calendar,
        '2026-03-02',
      ),
    ).toBe(7);
    expect(
      plannedPpmAt(
        { kind: 'linear', plannedStart: '2026-03-02', plannedFinish: '2026-03-02' },
        calendar,
        '2026-03-02',
      ),
    ).toBe(1_000_000);
  });
});

describe('plannedSpanOf', () => {
  const curve = (...points: readonly [string, number][]): LeafPlan => ({
    kind: 'override',
    points: points.map(([date, ppm]) => ({ date, ppm })),
  });

  it('gives a linear plan its own dates', () => {
    const plan: LeafPlan = {
      kind: 'linear',
      plannedStart: '2026-03-02',
      plannedFinish: '2026-04-10',
    };

    expect(plannedSpanOf(plan)).toEqual({ start: '2026-03-02', finish: '2026-04-10' });
  });

  it('starts a curve where it last stands at nothing and ends it where it first is full', () => {
    const plan = curve(
      ['2026-05-01', 1_000_000],
      ['2026-01-01', 0],
      ['2026-02-01', 0],
      ['2026-03-01', 400_000],
      ['2026-06-01', 1_000_000],
    );

    expect(plannedSpanOf(plan)).toEqual({ start: '2026-02-01', finish: '2026-05-01' });
  });

  it('starts at the first point when the curve never stands at nothing', () => {
    expect(plannedSpanOf(curve(['2026-03-01', 200_000], ['2026-04-01', 1_000_000]))).toEqual({
      start: '2026-03-01',
      finish: '2026-04-01',
    });
  });

  it('has no finish while the curve never reaches the whole', () => {
    expect(plannedSpanOf(curve(['2026-03-01', 0], ['2026-04-01', 900_000]))).toEqual({
      start: '2026-03-01',
      finish: null,
    });
  });

  it('has no dates for a curve that plans nothing', () => {
    expect(plannedSpanOf(curve())).toEqual({ start: null, finish: null });
    expect(plannedSpanOf(curve(['2026-03-01', 0]))).toEqual({ start: null, finish: null });
  });
});
