/** The words of this area, and the Arabic or English of what the data carries in both. */
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import type { Facts } from './views';

export function useWords() {
  const { t, i18n } = useTranslation('showcase-people');
  const format = useFormatters();
  const isArabic = i18n.resolvedLanguage === 'ar';
  // The keys come from the data (document types, party types), so they are checked by the test
  // that renders every page rather than by the type of `t`.
  const translate = t as unknown as (key: string, values?: Record<string, string>) => string;
  const word = (key: string, values?: Record<string, string>): string => translate(key, values);
  return {
    t: word,
    format,
    isArabic,
    dir: isArabic ? ('rtl' as const) : ('ltr' as const),
    number: (value: number) => format.number(value),
    pick: (english: string, arabic: string) => (isArabic ? arabic : english),
    country: (code: string) =>
      new Intl.DisplayNames([format.locale], { type: 'region' }).of(code) ?? code,
    companyName: (facts: Facts, id: string | null) =>
      id === null
        ? word('common.smallCompanies')
        : (facts.companies.find((company) => company.id === id)?.name ?? id),
    trade: (facts: Facts, name: string | null) => {
      if (name === null) return word('common.otherTrades');
      const found = facts.trades.find((trade) => trade.name === name);
      return isArabic ? (found?.name_ar ?? name) : name;
    },
  };
}
