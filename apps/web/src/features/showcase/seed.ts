/**
 * The example data states its dates against the day a copy is made (`docs/design/demo-seed/
 * README.md`). Here that day is today, in UAE time, so the story is always current.
 */
import { useMemo } from 'react';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';
import { useFormatters } from '../../i18n/use-formatters';

const DAY_MS = 86_400_000;

/** Today in the UAE, as `YYYY-MM-DD`. */
export function uaeToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(now);
}

/** `today` moved by whole days. */
export function dayFrom(today: string, offset: number): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + offset * DAY_MS).toISOString().slice(0, 10);
}

/** A `YYYY-MM-DD` as a moment the formatters print as that same day. */
export const asDate = (day: string): Date => new Date(`${day}T12:00:00+04:00`);

const TUESDAY = 2;

/**
 * Meetings are numbered by their kind. The weekly one is held on a Tuesday: the last one on or
 * before the day of the data, the next one on or after it. Any other meeting avoids the weekend.
 */
function meetingDays(value: object, today: string): object {
  const { number, held_day: held, scheduled_day: scheduled } = value as Record<string, unknown>;
  if (typeof number !== 'string' || !number.startsWith('MOM-')) return value;
  const day = typeof held === 'number' ? held : scheduled;
  if (typeof day !== 'number') return value;
  const weekday = asDate(dayFrom(today, day)).getUTCDay();
  let moved = day;
  if (number.startsWith('MOM-LH-WPM-')) {
    moved +=
      typeof held === 'number' ? -((weekday - TUESDAY + 7) % 7) : (TUESDAY - weekday + 7) % 7;
  } else if (weekday === 0 || weekday === 6) {
    moved += weekday === 0 ? 1 : 2;
  }
  return { ...value, held_day: typeof held === 'number' ? moved : held, scheduled_day: moved };
}

/**
 * `due_day: -3` gains `due_date: '2026-…'`, `day` gains `date`, and `{date:-6}` in a text is
 * written out. The offsets stay as they are.
 */
export function resolveSeed(
  value: unknown,
  today: string,
  write: (day: string) => string,
): unknown {
  if (typeof value === 'string') {
    return value.replaceAll(/\{date:(-?\d+)\}/g, (_, offset: string) =>
      write(dayFrom(today, Number(offset))),
    );
  }
  if (Array.isArray(value)) return value.map((item) => resolveSeed(item, today, write));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(meetingDays(value, today)).flatMap(([key, item]) => {
      const entry = [key, resolveSeed(item, today, write)] as const;
      const name = /^(.*_)?day$/.exec(key);
      if (!name || !Number.isInteger(item)) return [entry];
      return [entry, [`${name[1] ?? ''}date`, dayFrom(today, item as number)] as const];
    }),
  );
}

/**
 * One file of the example data, dates resolved, checked and typed by `parse`. Keep `parse` outside
 * the component (a zod schema's `parse`, bound), or the work is redone on every render.
 */
export function useSeed<T>(data: unknown, parse: (resolved: unknown) => T): T {
  const formatters = useFormatters();
  return useMemo(
    () => parse(resolveSeed(data, uaeToday(), (day) => formatters.date(asDate(day)))),
    [data, parse, formatters],
  );
}

/** Nothing happens on a Sunday or on 1 January; offices are closed on Saturdays as well. */
function isDayOff(day: string, worksSaturday: boolean): boolean {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return weekday === 0 || (weekday === 6 && !worksSaturday) || day.endsWith('-01-01');
}

/**
 * Moves each `day` and `*_day` to a working day of the one who acts, before `resolveSeed`: the
 * past further back and the future further on, so that nothing changes side of today and the
 * order of a record's dates stays. `site` is the site's week, Monday to Saturday.
 */
export function onWorkingDays(value: unknown, today: string, week: 'office' | 'site'): unknown {
  if (Array.isArray(value)) return value.map((item) => onWorkingDays(item, today, week));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (!/^(.*_)?day$/.test(key) || !Number.isInteger(item)) {
        return [key, onWorkingDays(item, today, week)];
      }
      let offset = item as number;
      const step = offset < 0 ? -1 : 1;
      while (isDayOff(dayFrom(today, offset), week === 'site')) offset += step;
      return [key, offset];
    }),
  );
}
