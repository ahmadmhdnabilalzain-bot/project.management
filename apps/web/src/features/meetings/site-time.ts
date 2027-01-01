import { DEFAULT_TIME_ZONE } from '../../i18n/format';

/** Today's date on site as `YYYY-MM-DD`, whatever the viewer's machine says. */
export function siteToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DEFAULT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The time of day on site as `HH:mm`, as a time input takes it. */
export function siteClock(at: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DEFAULT_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(at));
}
