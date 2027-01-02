import { useCallback } from 'react';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';
import { useFormatters } from '../../i18n/use-formatters';

/**
 * "5 Jan 2027, 09:00–10:00" on the site's clock; without an end, the start alone. An end on another
 * day is written with its own date.
 */
export function useSlotTime() {
  const format = useFormatters();
  return useCallback(
    (startsAt: string, endsAt?: string) => {
      const time = new Intl.DateTimeFormat(format.locale, {
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
        timeZone: DEFAULT_TIME_ZONE,
      });
      const comma = format.locale.startsWith('ar') ? '،' : ',';
      const day = (at: string) => format.date(new Date(at));
      // The hours stay left to right inside an Arabic sentence.
      const hours = (...at: string[]) =>
        `\u2066${at.map((one) => time.format(new Date(one))).join('–')}\u2069`;
      const onOneDay = (from: string, ...to: string[]) =>
        `${day(from)}${comma} ${hours(from, ...to)}`;
      if (endsAt === undefined) return onOneDay(startsAt);
      if (day(startsAt) === day(endsAt)) return onOneDay(startsAt, endsAt);
      return `${onOneDay(startsAt)} – ${onOneDay(endsAt)}`;
    },
    [format],
  );
}
