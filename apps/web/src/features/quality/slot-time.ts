import { useCallback } from 'react';
import { DEFAULT_TIME_ZONE } from '../../i18n/format';
import { useFormatters } from '../../i18n/use-formatters';

/** "5 Jan 2027, 09:00–10:00" on the site's clock; without an end, the start alone. */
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
      const clock = [startsAt, ...(endsAt === undefined ? [] : [endsAt])]
        .map((at) => time.format(new Date(at)))
        .join('–');
      const comma = format.locale.startsWith('ar') ? '،' : ',';
      // The hours stay left to right inside an Arabic sentence.
      return `${format.date(new Date(startsAt))}${comma} \u2066${clock}\u2069`;
    },
    [format],
  );
}
