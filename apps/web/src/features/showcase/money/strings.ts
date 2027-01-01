import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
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
  const { i18n } = useTranslation();
  return {
    /** The data's own words, in the language read. */
    pick: (en: string, ar: string) => (i18n.resolvedLanguage === 'ar' ? ar : en),
    locale: formatters.locale,
    number: (value: number) => formatters.number(value),
    date: (day: string) => formatters.date(asDate(day)),
  };
}
