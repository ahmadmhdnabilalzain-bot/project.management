/** What every communication page needs: words in both languages, names and days. */
import { useTranslation } from 'react-i18next';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, dayFrom, uaeToday } from '../seed';
import { useOperations, useOwn, useParties } from './data';
import { allActions } from './model';

export const NS = 'showcase-communication';

/** The women among the example people, whose Arabic verbs are feminine. */
const WOMEN: ReadonlySet<string> = new Set(
  ['nadia', 'mei', 'hana', 'anouk', 'ines', 'salma', 'dina', 'reema', 'priya', 'leyla'].map(
    (name) => `u-${name}`,
  ),
);

export function useWords() {
  const { t, i18n } = useTranslation(NS);
  const format = useFormatters();
  const parties = useParties();
  const isArabic = i18n.resolvedLanguage === 'ar';
  const today = uaeToday();
  const day = (offset: number): string => format.date(asDate(dayFrom(today, offset)));
  const weekday = (offset: number): string =>
    new Intl.DateTimeFormat(format.locale, { weekday: 'long', timeZone: 'Asia/Dubai' }).format(
      asDate(dayFrom(today, offset)),
    );
  return {
    t,
    format,
    isArabic,
    today,
    /** The Arabic text where there is one and Arabic is read. */
    pick: (en: string, ar: string | null | undefined): string => (isArabic && ar ? ar : en),
    /** A day counted from today, as a date. */
    day,
    weekday,
    person: (id: string | null): string => parties.personas.find((p) => p.id === id)?.name ?? '—',
    /** A day with its weekday, as minutes say it. */
    when: (offset: number): string => `${weekday(offset)} ${day(offset)}`,
    /** For the Arabic verbs: a woman did it. */
    gender: (id: string | null): '' | '_female' => (id !== null && WOMEN.has(id) ? '_female' : ''),
    company: (id: string | null): string => parties.companies.find((c) => c.id === id)?.name ?? '—',
    companyOfPerson: (id: string): string | undefined =>
      parties.personas.find((p) => p.id === id)?.company,
  };
}

export function useActions() {
  const { meetings, actions } = useOperations();
  const followUps = useOwn().provisional_action_follow_up;
  return allActions(meetings, followUps, actions, uaeToday());
}
