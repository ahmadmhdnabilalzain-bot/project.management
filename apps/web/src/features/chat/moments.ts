/** Dates and times as a conversation shows them, in site time. */
import type { Formatters } from '../../i18n/format';

const DAY_MS = 86_400_000;

const dayKey = (format: Formatters, instant: string | number): string =>
  format.date(new Date(instant));

/** The time for today's, the date for an older one. */
export function shortMoment(format: Formatters, instant: string, now = Date.now()): string {
  const at = new Date(instant);
  return dayKey(format, instant) === dayKey(format, now) ? format.time(at) : format.date(at);
}

/** Which day a stretch of messages belongs to: today, yesterday, or the date. */
export function dayName(
  format: Formatters,
  instant: string,
  words: { readonly today: string; readonly yesterday: string },
  now = Date.now(),
): string {
  const day = dayKey(format, instant);
  if (day === dayKey(format, now)) return words.today;
  return day === dayKey(format, now - DAY_MS) ? words.yesterday : day;
}
