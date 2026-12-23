import type { ReactNode } from 'react';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { useFormatters } from '../../../i18n/use-formatters';
import type { PageProps } from '../define-area';
import { asDate } from '../seed';
import ar from './locales/ar.json';
import en from './locales/en.json';

declare module '../../../i18n/resources' {
  interface LazyNamespaces {
    'showcase-money': typeof en;
  }
}

export const moneyPage = (Page: (props: PageProps) => ReactNode) =>
  withNamespace('showcase-money', { en, ar }, Page);

/** Amounts and dates as every money page writes them. */
export function useMoneyFormat() {
  const formatters = useFormatters();
  return {
    locale: formatters.locale,
    number: (value: number) => formatters.number(value),
    date: (day: string) => formatters.date(asDate(day)),
  };
}
