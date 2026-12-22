import { describe, expect, it } from 'vitest';
import { siteDate, weatherDays, type DayReading } from './weather-days.js';

const reading = (observedAt: string, extra: Partial<DayReading> = {}): DayReading => ({
  observedAt: new Date(observedAt),
  timeZone: 'Asia/Dubai',
  temperatureC: 30,
  heatIndexC: null,
  windSpeedKmh: 10,
  rainMm: 0,
  visibilityM: 10_000,
  events: [],
  ...extra,
});

describe('siteDate', () => {
  it('puts_a_late_utc_instant_on_the_next_dubai_day', () => {
    expect(siteDate(new Date('2026-07-01T19:59:59Z'), 'Asia/Dubai')).toBe('2026-07-01');
    expect(siteDate(new Date('2026-07-01T20:00:00Z'), 'Asia/Dubai')).toBe('2026-07-02');
  });
});

const WEEK = { from: '2026-07-01', to: '2026-07-03' };
const TODAY = '2026-07-10';

describe('weatherDays', () => {
  it('lists_each_day_that_crossed_with_what_crossed_and_its_reading_count', () => {
    const { crossed, missing } = weatherDays(
      [
        reading('2026-07-02T08:00:00Z', { events: ['sandstorm', 'fog'] }),
        reading('2026-07-01T08:00:00Z', { temperatureC: 46 }),
        reading('2026-07-01T09:00:00Z'),
        reading('2026-07-03T08:00:00Z'),
      ],
      { temperatureAtLeastC: 45, events: ['sandstorm'] },
      WEEK,
      TODAY,
    );

    expect(crossed).toEqual([
      { date: '2026-07-01', crossed: ['temperature'], observationCount: 2 },
      { date: '2026-07-02', crossed: ['sandstorm'], observationCount: 1 },
    ]);
    expect(missing).toEqual([]);
  });

  it.each([
    [{ temperatureAtLeastC: 30 }, 'temperature'],
    [{ windSpeedAtLeastKmh: 10 }, 'windSpeed'],
    [{ rainAtLeastMm: 0 }, 'rain'],
    [{ visibilityAtMostM: 10_000 }, 'visibility'],
  ] as const)('counts_a_reading_exactly_on_the_threshold %j', (thresholds, measure) => {
    const day = { from: '2026-07-01', to: '2026-07-01' };
    expect(weatherDays([reading('2026-07-01T08:00:00Z')], thresholds, day, TODAY)).toMatchObject({
      crossed: [{ crossed: [measure] }],
    });
  });

  it('shows_a_day_without_readings_as_missing_but_not_a_day_still_to_come', () => {
    const result = weatherDays([reading('2026-07-01T08:00:00Z')], {}, WEEK, '2026-07-02');
    expect(result).toEqual({
      crossed: [],
      missing: [{ date: '2026-07-02', measures: ['readings'] }],
    });
  });

  it('shows_an_unreported_measure_as_missing_and_never_as_zero', () => {
    const silent = reading('2026-07-01T08:00:00Z', {
      temperatureC: null,
      windSpeedKmh: null,
      rainMm: null,
      visibilityM: null,
    });
    const day = { from: '2026-07-01', to: '2026-07-01' };

    const result = weatherDays(
      [silent],
      { heatIndexAtLeastC: -20, rainAtLeastMm: 0, visibilityAtMostM: 1_000 },
      day,
      TODAY,
    );

    expect(result).toEqual({
      crossed: [],
      missing: [{ date: '2026-07-01', measures: ['heatIndex', 'rain', 'visibility'] }],
    });
  });
});
