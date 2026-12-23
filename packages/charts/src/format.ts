import type { ChartFormatters } from './types.js';

export interface ChartFormatterOptions {
  /** BCP 47 tag with the numbering system, for example `ar-AE-u-nu-latn` (the web `Formatters.locale`). */
  readonly locale: string;
}

/**
 * Calendar dates are zone-less (`YYYY-MM-DD`, Asia/Dubai calendar days), parsed as UTC midnight and
 * formatted in UTC so the day never shifts with the viewer's machine zone.
 */
export function createChartFormatters({ locale }: ChartFormatterOptions): ChartFormatters {
  const axis = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  // Where the axis passes a new year it says which.
  const year = new Intl.DateTimeFormat(locale, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  return {
    number: (value, options) => new Intl.NumberFormat(locale, options).format(value),
    axisDate: (epochMs) => {
      const day = new Date(epochMs);
      const isNewYear = day.getUTCMonth() === 0 && day.getUTCDate() === 1;
      return (isNewYear ? year : axis).format(epochMs);
    },
    fullDate: (epochMs) => full.format(epochMs),
  };
}
