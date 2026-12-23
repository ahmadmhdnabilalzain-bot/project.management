import { DEFAULT_TIME_ZONE } from '../../i18n/format';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The calendar day in site time, as `2026-12-22`. */
const siteDay = (at: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(at);

const sentence = (text: string, locale: string) =>
  text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);

/**
 * When an update came, as people say it: minutes within the hour, then today or yesterday with the
 * time, then the date. Always site time.
 */
export function updateTime(at: Date, now: Date, locale: string): string {
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const age = Math.max(0, now.getTime() - at.getTime());
  if (age < MINUTE) return sentence(relative.format(0, 'second'), locale);
  if (age < HOUR) return relative.format(-Math.floor(age / MINUTE), 'minute');
  const clock = new Intl.DateTimeFormat(locale, {
    timeStyle: 'short',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
  const day = siteDay(at.getTime());
  const near = [0, -1].find((offset) => siteDay(now.getTime() + offset * DAY) === day);
  if (near !== undefined) {
    const comma = locale.startsWith('ar') ? '، ' : ', ';
    return `${sentence(relative.format(near, 'day'), locale)}${comma}${clock}`;
  }
  // The month by name: in Arabic the medium style is digits only.
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: DEFAULT_TIME_ZONE,
  }).format(at);
}
