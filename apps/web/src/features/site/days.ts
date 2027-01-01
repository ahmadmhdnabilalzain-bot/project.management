/**
 * The month as days. A station's readings and what a company typed stay separate rows: they are
 * evidence of different strength (design 03 section 3.2.1). A day with neither is "no record",
 * never fair weather.
 */
import type { WeatherEntryResponse, WeatherEvent, WeatherObservationResponse } from '@pm/contracts';

export interface Period {
  readonly from: string;
  readonly to: string;
}

export interface Limits {
  readonly heat?: number | undefined;
  readonly wind?: number | undefined;
  readonly rain?: number | undefined;
  readonly dust?: boolean | undefined;
}

export interface DayRow {
  readonly id: string;
  readonly date: string;
  /** Absent: nothing was received or typed. */
  readonly source?: 'station' | { readonly typedBy: string };
  readonly temperatureMinC: number | null;
  readonly temperatureMaxC: number | null;
  readonly humidityMaxPct: number | null;
  readonly windMaxKmh: number | null;
  readonly rainMm: number | null;
  readonly events: readonly WeatherEvent[];
}

const DAY_MS = 86_400_000;

/** The Dubai calendar date of an instant: 21:00 UTC is already tomorrow there. */
export const dubaiDate = (instant: Date): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(instant);

/** The whole of a month, `YYYY-MM`, which is never more than the 31 days a list takes. */
export function periodOf(month: string): Period {
  const [year = 0, number = 1] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

const extreme = (pick: (...values: number[]) => number, values: (number | null)[]) => {
  const known = values.filter((value) => value !== null);
  return known.length === 0 ? null : pick(...known);
};

const empty = (date: string): DayRow => ({
  id: `${date}-none`,
  date,
  temperatureMinC: null,
  temperatureMaxC: null,
  humidityMaxPct: null,
  windMaxKmh: null,
  rainMm: null,
  events: [],
});

function stationRow(date: string, readings: readonly WeatherObservationResponse[]): DayRow {
  const rain = readings.map((one) => one.rainMm).filter((value) => value !== null);
  return {
    id: `${date}-station`,
    date,
    source: 'station',
    temperatureMinC: extreme(
      Math.min,
      readings.map((one) => one.temperatureC),
    ),
    temperatureMaxC: extreme(
      Math.max,
      readings.map((one) => one.temperatureC),
    ),
    humidityMaxPct: extreme(
      Math.max,
      readings.map((one) => one.humidityPct),
    ),
    windMaxKmh: extreme(
      Math.max,
      readings.map((one) => one.windSpeedKmh),
    ),
    rainMm: rain.length === 0 ? null : Math.round(rain.reduce((a, b) => a + b, 0) * 10) / 10,
    events: [...new Set(readings.flatMap((one) => one.events))],
  };
}

/** Every day of the period up to today, newest first. */
export function dayRows(
  period: Period,
  today: string,
  readings: readonly WeatherObservationResponse[],
  entries: readonly WeatherEntryResponse[],
): DayRow[] {
  const byDay = new Map<string, WeatherObservationResponse[]>();
  for (const reading of readings) {
    if (reading.superseded) continue;
    const date = dubaiDate(new Date(reading.observedAt));
    byDay.set(date, [...(byDay.get(date) ?? []), reading]);
  }
  const rows: DayRow[] = [];
  const last = period.to < today ? period.to : today;
  for (let at = Date.parse(last); at >= Date.parse(period.from); at -= DAY_MS) {
    const date = new Date(at).toISOString().slice(0, 10);
    const station = byDay.get(date);
    const typed = entries.filter((entry) => entry.date === date && !entry.superseded);
    if (station) rows.push(stationRow(date, station));
    rows.push(
      ...typed.map((entry) => ({
        ...entry,
        id: `${date}-${entry.organisationId}`,
        source: { typedBy: entry.organisationId },
      })),
    );
    if (!station && typed.length === 0) rows.push(empty(date));
  }
  return rows;
}

export type Measure = 'heat' | 'wind' | 'rain' | 'dust';

/** Which limits a row reached. A measure nobody reported reaches nothing. */
export function reached(row: DayRow, limits: Limits): Measure[] {
  const over = (value: number | null, limit: number | undefined) =>
    value !== null && limit !== undefined && value >= limit;
  return [
    ...(over(row.temperatureMaxC, limits.heat) ? (['heat'] as const) : []),
    ...(over(row.windMaxKmh, limits.wind) ? (['wind'] as const) : []),
    ...(over(row.rainMm, limits.rain) ? (['rain'] as const) : []),
    ...(limits.dust && row.events.includes('sandstorm') ? (['dust'] as const) : []),
  ];
}
