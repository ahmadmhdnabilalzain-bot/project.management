import type { WeatherEvent } from '@pm/contracts';

/** A day crosses when any reading of it reaches any threshold given. */
export interface WeatherThresholds {
  readonly temperatureAtLeastC?: number;
  readonly heatIndexAtLeastC?: number;
  readonly windSpeedAtLeastKmh?: number;
  readonly rainAtLeastMm?: number;
  readonly visibilityAtMostM?: number;
  readonly events?: readonly WeatherEvent[];
}

export interface DayReading {
  readonly observedAt: Date;
  readonly timeZone: string;
  readonly temperatureC: number | null;
  readonly heatIndexC: number | null;
  readonly windSpeedKmh: number | null;
  readonly rainMm: number | null;
  readonly visibilityM: number | null;
  readonly events: readonly WeatherEvent[];
}

export type CrossedMeasure =
  'temperature' | 'heatIndex' | 'windSpeed' | 'rain' | 'visibility' | WeatherEvent;

/** Calendar days on site, `YYYY-MM-DD`. */
export interface Period {
  readonly from: string;
  readonly to: string;
}

export interface MissingDay {
  readonly date: string;
  /** `readings`: nothing was received for the day at all. */
  readonly measures: readonly ('readings' | CrossedMeasure)[];
}

export interface WeatherDaysResult {
  readonly crossed: readonly WeatherDay[];
  readonly missing: readonly MissingDay[];
}

export interface WeatherDay {
  /** The calendar day on site, `YYYY-MM-DD`. */
  readonly date: string;
  readonly crossed: readonly CrossedMeasure[];
  readonly observationCount: number;
}

/** The calendar day of an instant where the site is: 21:00 UTC is already tomorrow in Dubai. */
export function siteDate(instant: Date, timeZone: string): string {
  // en-CA writes a date as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function crossedBy(reading: DayReading, limits: WeatherThresholds): CrossedMeasure[] {
  const reaches = (value: number | null, limit: number | undefined): boolean =>
    value !== null && limit !== undefined && value >= limit;
  const checks: readonly (readonly [CrossedMeasure, boolean])[] = [
    ['temperature', reaches(reading.temperatureC, limits.temperatureAtLeastC)],
    ['heatIndex', reaches(reading.heatIndexC, limits.heatIndexAtLeastC)],
    ['windSpeed', reaches(reading.windSpeedKmh, limits.windSpeedAtLeastKmh)],
    ['rain', reaches(reading.rainMm, limits.rainAtLeastMm)],
    [
      'visibility',
      reading.visibilityM !== null &&
        limits.visibilityAtMostM !== undefined &&
        reading.visibilityM <= limits.visibilityAtMostM,
    ],
  ];
  const events = reading.events.filter((event) => limits.events?.includes(event) ?? false);
  return [...checks.filter(([, hit]) => hit).map(([measure]) => measure), ...events];
}

/** The measures the caller asked about, with how to read each from a reading. */
const ASKED: readonly (readonly [
  CrossedMeasure,
  keyof WeatherThresholds,
  (reading: DayReading) => number | null,
])[] = [
  ['temperature', 'temperatureAtLeastC', (reading) => reading.temperatureC],
  ['heatIndex', 'heatIndexAtLeastC', (reading) => reading.heatIndexC],
  ['windSpeed', 'windSpeedAtLeastKmh', (reading) => reading.windSpeedKmh],
  ['rain', 'rainAtLeastMm', (reading) => reading.rainMm],
  ['visibility', 'visibilityAtMostM', (reading) => reading.visibilityM],
];

/** The days of a period that has started: both ends included, none after today on site. */
function elapsedDates({ from, to }: Period, today: string): string[] {
  const dates: string[] = [];
  for (
    let day = new Date(`${from}T00:00:00Z`);
    day <= new Date(`${to}T00:00:00Z`);
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    dates.push(day.toISOString().slice(0, 10));
  }
  return dates.filter((date) => date <= today);
}

export const daysWithoutReadings = (
  period: Period,
  today: string,
  daysWithReadings: readonly string[],
): string[] => {
  const present = new Set(daysWithReadings);
  return elapsedDates(period, today).filter((date) => !present.has(date));
};

/**
 * The days on which a threshold was crossed, and the days that cannot be judged: no reading at
 * all, or none that reported a measure the caller asked about. Silence is never "not crossed".
 */
export function weatherDays(
  readings: readonly DayReading[],
  thresholds: WeatherThresholds,
  period: Period,
  today: string,
): WeatherDaysResult {
  const byDate = new Map<string, DayReading[]>();
  for (const reading of readings) {
    const date = siteDate(reading.observedAt, reading.timeZone);
    byDate.set(date, [...(byDate.get(date) ?? []), reading]);
  }
  const crossed: WeatherDay[] = [];
  const missing: MissingDay[] = [];
  for (const date of elapsedDates(period, today)) {
    const day = byDate.get(date);
    if (day === undefined) {
      missing.push({ date, measures: ['readings'] });
      continue;
    }
    const hits = [...new Set(day.flatMap((reading) => crossedBy(reading, thresholds)))];
    if (hits.length > 0) {
      crossed.push({ date, crossed: hits, observationCount: day.length });
    }
    const unmeasured = ASKED.filter(
      ([, limit, valueOf]) =>
        thresholds[limit] !== undefined && day.every((reading) => valueOf(reading) === null),
    ).map(([measure]) => measure);
    if (unmeasured.length > 0) {
      missing.push({ date, measures: unmeasured });
    }
  }
  return { crossed, missing };
}
