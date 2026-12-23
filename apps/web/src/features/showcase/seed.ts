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
    Object.entries(value).flatMap(([key, item]) => {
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
