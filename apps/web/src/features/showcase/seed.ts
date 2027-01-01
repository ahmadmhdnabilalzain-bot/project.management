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
 * The day the example's contracts and programme were written. Their dates are facts: they stay the
 * same on whatever day somebody opens the demo, while what lives around today keeps moving.
 */
export const DATA_DATE = '2026-12-23';

/** A written offset of a fixed date, counted from `today` instead. */
export const contractDay = (day: number, today: string): number =>
  day - (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${DATA_DATE}T00:00:00Z`)) / DAY_MS;

/** The start and the end of a contract (they alone carry a retention) do not move with the day. */
function fixedDays(value: object, today: string): object {
  const {
    retention_pct: retention,
    start_day: start,
    end_day: end,
  } = value as Record<string, unknown>;
  if (retention === undefined || typeof start !== 'number' || typeof end !== 'number') return value;
  return { ...value, start_day: contractDay(start, today), end_day: contractDay(end, today) };
}

const TUESDAY = 2;

const isWeekend = (date: string): boolean => [0, 6].includes(asDate(date).getUTCDay());

/** What has happened moves back to a working day, what is due moves on to one. */
function rfiDays(record: Readonly<Record<string, unknown>>, today: string): object {
  const moved = { ...record };
  for (const [key, step] of [
    ['raised_day', -1],
    ['response_due_day', 1],
    ['answered_day', -1],
  ] as const) {
    let day = moved[key];
    if (typeof day !== 'number') continue;
    while (isWeekend(dayFrom(today, day))) day += step;
    moved[key] = day;
  }
  return moved;
}

/**
 * Meetings are numbered by their kind. The weekly one is held every Tuesday: the data's last one
 * (within the past week) is the last Tuesday before today and its next one the first from today,
 * with the others whole weeks from them. Any other meeting avoids the weekend. A request for
 * information is raised, due and answered on a working day.
 */
function workingDates(value: object, today: string): object {
  const record = value as Record<string, unknown>;
  const { number, held_day: held, scheduled_day: scheduled } = record;
  if (typeof number !== 'string') return value;
  if (number.startsWith('RFI-')) return rfiDays(record, today);
  if (!number.startsWith('MOM-')) return value;
  const day = typeof held === 'number' ? held : scheduled;
  if (typeof day !== 'number') return value;
  const weekday = asDate(dayFrom(today, day)).getUTCDay();
  let moved = day;
  if (number.startsWith('MOM-LH-WPM-')) {
    const now = asDate(today).getUTCDay();
    moved =
      typeof held === 'number'
        ? -(((now - TUESDAY + 6) % 7) + 1) - 7 * Math.floor((-day - 1) / 7)
        : ((TUESDAY - now + 7) % 7) + 7 * Math.floor(Math.max(day - 1, 0) / 7);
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
    Object.entries(workingDates(fixedDays(value, today), today)).flatMap(([key, item]) => {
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
export function useSeed<T>(
  data: unknown,
  parse: (resolved: unknown) => T,
  /** The data's own day, for a file of past facts whose dates stay as they were written. */
  writtenOn?: string,
): T {
  const formatters = useFormatters();
  return useMemo(
    () => parse(resolveSeed(data, writtenOn ?? uaeToday(), (day) => formatters.date(asDate(day)))),
    [data, parse, formatters, writtenOn],
  );
}
