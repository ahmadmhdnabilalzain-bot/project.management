import { asDate, DATA_DATE } from '../seed';
/** The rows of the Gantt chart and the dates along its top. */
import type { Activity } from './model/programme';
import type { Site } from './page';

export type Zoom = 'month' | 'week';
const DAY_MS = 86_400_000;

export type Row =
  | { readonly kind: 'milestones' }
  | { readonly kind: 'group'; readonly pkg: string; readonly rows: readonly Activity[] }
  | { readonly kind: 'milestone'; readonly id: string }
  | { readonly kind: 'activity'; readonly activity: Activity };

export const rowKey = (row: Row): string =>
  row.kind === 'group'
    ? row.pkg
    : row.kind === 'activity'
      ? row.activity.id
      : row.kind === 'milestone'
        ? row.id
        : 'milestones';

/** Months and, at week zoom, weeks between two days, with where each starts. */
export function ticks(site: Site, from: number, to: number, zoom: Zoom) {
  const months: { day: number; label: string }[] = [];
  const weeks: { day: number; label: string }[] = [];
  const month = new Intl.DateTimeFormat(site.format.locale, {
    month: 'short',
    ...(zoom === 'week' ? { year: 'numeric' as const } : {}),
    timeZone: 'Asia/Dubai',
  });
  const year = new Intl.DateTimeFormat(site.format.locale, {
    year: 'numeric',
    timeZone: 'Asia/Dubai',
  });
  const dayOfMonth = new Intl.DateTimeFormat('en-CA', { day: 'numeric', timeZone: 'Asia/Dubai' });
  const todayMs = asDate(DATA_DATE).getTime();
  for (let day = from; day <= to; day += 1) {
    const at = new Date(todayMs + day * DAY_MS);
    if (day === from || dayOfMonth.format(at) === '1') {
      const isFirst = months.length === 0 || at.getUTCMonth() === 0;
      months.push({
        day,
        label:
          zoom === 'month' && isFirst ? `${month.format(at)} ${year.format(at)}` : month.format(at),
      });
    }
    // Weeks start on Monday, the first working day.
    if (zoom === 'week' && at.getUTCDay() === 1) {
      weeks.push({ day, label: site.format.number(Number(dayOfMonth.format(at))) });
    }
  }
  return { months, weeks };
}
