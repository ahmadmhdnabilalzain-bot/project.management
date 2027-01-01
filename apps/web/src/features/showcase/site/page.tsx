/** Every page of the area: its words and its records, computed once for the page. */
import { useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { withNamespace } from '../../../i18n/lazy-namespace';
import { useFormatters } from '../../../i18n/use-formatters';
import { useLanguage } from '../../../i18n/use-language';
import type { PageProps } from '../define-area';
import { DATA_DATE, asDate, dayFrom, uaeToday } from '../seed';
import { useSiteData } from './data';
import type {} from './locale-types';
import ar from './locales/ar.json';
import en from './locales/en.json';
import { schedule } from './model/programme';

export function useSite() {
  const { t } = useTranslation('showcase-site');
  const format = useFormatters();
  const language = useLanguage();
  const data = useSiteData();
  const activities = useMemo(
    () => schedule(data.programme.activities, data.project),
    [data.programme, data.project],
  );
  return useMemo(() => {
    const today = uaeToday();
    const names = new Map(
      [...data.parties.companies, ...data.parties.personas].map((r) => [r.id, r.name]),
    );
    const dayDate = (day: number) => asDate(dayFrom(today, day));
    return {
      t,
      format,
      language,
      data,
      activities,
      today,
      dayDate,
      isoDay: (day: number) => dayFrom(today, day),
      isoPlanDay: (day: number) => dayFrom(DATA_DATE, day),
      date: (day: number) => format.date(dayDate(day)),
      /** A day of the programme or the contract, whose date is fixed. */
      planDate: (day: number) => format.date(asDate(dayFrom(DATA_DATE, day))),
      /** A percentage of 100. */
      percent: (value: number, digits = 1) =>
        format.number(value / 100, { style: 'percent', maximumFractionDigits: digits }),
      /** A company or person of the example data by its id. */
      nameOf: (id: string) => names.get(id) ?? id,
      /** A record's name or text in the language shown. */
      nameIn: (record: { readonly name: string; readonly name_ar: string }) =>
        language === 'ar' ? record.name_ar : record.name,
      noteIn: (record: { readonly note: string; readonly note_ar: string }) =>
        language === 'ar' ? record.note_ar : record.note,
    };
  }, [t, format, language, data, activities]);
}

export type Site = ReturnType<typeof useSite>;

export function sitePage(Page: ComponentType<PageProps>) {
  return withNamespace('showcase-site', { en, ar }, Page);
}
