import { useCallback } from 'react';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';
import { useLanguage } from '../../i18n/use-language';

const DAY_MS = 86_400_000;

/** Midnight UTC of the day on site, so that two of them differ by whole days. */
const siteDay = (at: Date) =>
  Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: DEFAULT_TIME_ZONE }).format(at));

/** "in 3 days", "2 days ago": calendar days on site, in the reader's language and Latin digits. */
export function useDaysAway(): (date: Date, now: Date) => string {
  const language = useLanguage();
  return useCallback(
    (date, now) =>
      new Intl.RelativeTimeFormat(`${language}-AE-u-nu-latn`, { numeric: 'auto' }).format(
        Math.round((siteDay(date) - siteDay(now)) / DAY_MS),
        'day',
      ),
    [language],
  );
}
