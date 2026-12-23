import { useMemo } from 'react';
import type { Site } from './page';

/** What every chart of the area is given: the words of its table, the figures and the direction. */
export function useChartSetup(site: Site) {
  const { t, format, language } = site;
  return useMemo(
    () => ({
      dir: language === 'ar' ? ('rtl' as const) : ('ltr' as const),
      formatters: chartFormatters(format.locale),
      labels: {
        showTable: t('progress.showTable'),
        hideTable: t('progress.hideTable'),
        legend: t('progress.legend'),
        xAxis: t('progress.date'),
        noValue: t('progress.noValue'),
        planned: t('progress.planned'),
        actual: t('progress.actual'),
        certified: t('progress.certified'),
        forecast: t('progress.forecast'),
        today: t('programme.today'),
      },
    }),
    [t, format, language],
  );
}

// The same three functions as `createChartFormatters`, without loading the chart chunk early.
function chartFormatters(locale: string) {
  const axis = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' });
  return {
    number: (value: number, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(locale, options).format(value),
    axisDate: (epochMs: number) => axis.format(epochMs),
    fullDate: (epochMs: number) => full.format(epochMs),
  };
}
