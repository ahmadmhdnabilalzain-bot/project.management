/**
 * The site works Monday to Saturday: nothing happens on a Sunday or on 1 January. In the daily
 * reports and the weather, `day` counts such working days back from today; here each becomes a day
 * of the calendar. Nothing later than the present hour is shown as having happened.
 */
import { dayFrom } from '../../seed';
import type { DailySeed, DeliverySeed, Report, WeatherSeed } from '../data';

export interface Now {
  /** `YYYY-MM-DD` in the UAE. */
  readonly today: string;
  /** `HH:MM` in the UAE. */
  readonly time: string;
}

export function isSiteDay(iso: string): boolean {
  return new Date(`${iso}T12:00:00Z`).getUTCDay() !== 0 && !iso.endsWith('-01-01');
}

/** The calendar offset of the working day `back` steps before today (`0`: today). */
export function siteDayOffset(today: string, back: number): number {
  let offset = 0;
  for (let left = back; left > 0;) {
    offset -= 1;
    if (isSiteDay(dayFrom(today, offset))) left -= 1;
  }
  return offset;
}

/** A day on which nothing happens moves to the working day before it. */
function onSiteDay(today: string, offset: number): number {
  let at = offset;
  while (!isSiteDay(dayFrom(today, at))) at -= 1;
  return at;
}

export function reportsAt(
  seed: DailySeed,
  now: Now,
  started: ReadonlyMap<string, number | null>,
  deliveries: readonly DeliverySeed[],
): Report[] {
  const { today, time } = now;
  const received = new Map(
    deliveries.flatMap((d) =>
      d.received_day === null ? [] : [[d.id, onSiteDay(today, d.received_day)] as const],
    ),
  );
  const linked = seed.reports.flatMap((r) => r.deliveries.filter((d) => d.delivery !== null));
  return seed.reports
    .filter((r) => r.day < 0 || isSiteDay(today))
    .map((report) => {
      const day = siteDayOffset(today, -report.day);
      return {
        ...report,
        day,
        date: dayFrom(today, day),
        status: report.day === 0 && time < seed.site_hours.end ? 'drafting' : report.status,
        work: report.work.filter((w) => {
          const start = started.get(w.activity);
          return start !== null && start !== undefined && start <= day;
        }),
        deliveries: [
          ...linked.filter((d) => received.get(d.delivery ?? '') === day),
          ...report.deliveries.filter((d) => d.delivery === null),
        ],
      };
    });
}

export function weatherAt(seed: WeatherSeed, now: Now): WeatherSeed {
  const { today, time } = now;
  const counted = [...new Set(seed.observations.map((o) => o.day))].sort((a, b) => b - a);
  const offsetOf = new Map(counted.map((day) => [day, siteDayOffset(today, -day)]));
  const at = <T extends { readonly day: number }>(rows: readonly T[]) =>
    rows.flatMap((row) => {
      const day = offsetOf.get(row.day);
      return day === undefined ? [] : [{ ...row, day }];
    });
  const observations = at(seed.observations).filter(
    (o) => o.day < 0 || (isSiteDay(today) && o.site_time <= time),
  );
  // The station also reads on the days without work: quiet days, like the working day before.
  const earliest = Math.min(...offsetOf.values());
  for (let day = earliest + 1; day < 0; day += 1) {
    if (isSiteDay(dayFrom(today, day))) continue;
    const before = observations.filter((o) => o.day === onSiteDay(today, day));
    observations.push(
      ...before.map((o) => ({
        ...o,
        day,
        events: [],
        rain_mm: 0,
        wind_speed_kmh: Math.min(o.wind_speed_kmh, 18),
        visibility_m: 10000,
      })),
    );
  }
  return { ...seed, observations, manual_entries: at(seed.manual_entries) };
}
