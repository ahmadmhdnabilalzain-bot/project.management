/** What every screen of the area uses: its words, its dates and its status pills. */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_TIME_ZONE } from '../../../i18n/format';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate, dayFrom, uaeToday } from '../seed';
import { StatusPill, type BadgeTone, type RegisterFilter } from '../ui';
import { minutesOfDay } from './model';
import { localised } from './text';

export const NAMESPACE = 'showcase-quality-safety';

/** The words of the area. Keys are built from the data, so they are not typed here. */
export function useWords() {
  const { t, i18n } = useTranslation(NAMESPACE);
  const format = useFormatters();
  const language = i18n.resolvedLanguage ?? 'en';
  const word = (key: string, values?: Record<string, string | number>): string =>
    (t as unknown as (k: string, v?: object) => string)(key, values);
  return {
    word,
    language,
    format,
    /** A field with its Arabic beside it (`title`, `title_ar`). */
    text: <F extends string>(
      record: Readonly<Partial<Record<F | `${F}_ar`, string | null>>>,
      field: F,
    ) => localised(record, field, language),
    /** A day counted from today, as a date. */
    date: (day: number) => format.date(asDate(dayFrom(uaeToday(), day))),
    number: (value: number) => format.number(value),
    /** A floor's code; the two that are words are translated. */
    floor: (value: string) =>
      value === 'Roof' || value === 'Ground' ? word(`floor.${value}`) : value,
    /** Floor and place on it, with the comma of the language. */
    place: (floor: string, zone: string) =>
      `${floor === 'Roof' || floor === 'Ground' ? word(`floor.${floor}`) : floor}${
        language.startsWith('ar') ? '، ' : ', '
      }${zone}`,
  };
}

export type Words = ReturnType<typeof useWords>;

const TONES: Readonly<Record<string, BadgeTone>> = {
  pass: 'success',
  pass_with_comments: 'info',
  fail: 'danger',
  awaited: 'neutral',
  submitted: 'info',
  scheduled: 'info',
  inspected: 'neutral',
  closed: 'neutral',
  draft: 'neutral',
  issued: 'danger',
  acknowledged: 'warning',
  responded: 'warning',
  rectified: 'info',
  accepted: 'success',
  void: 'neutral',
  minor: 'neutral',
  major: 'warning',
  critical: 'danger',
  requested: 'info',
  active: 'success',
  suspended: 'warning',
  rejected: 'danger',
  open: 'danger',
  assigned: 'warning',
  verified: 'info',
  low: 'neutral',
  medium: 'warning',
  high: 'danger',
  none: 'neutral',
  actions_open: 'warning',
  met: 'success',
  below: 'danger',
};

/** A status as a pill: `group` names its words. */
export function Pill({
  group,
  value,
  tone,
}: {
  readonly group: string;
  readonly value: string;
  readonly tone?: BadgeTone;
}) {
  const { word } = useWords();
  return (
    <StatusPill tone={tone ?? TONES[value] ?? 'neutral'}>{word(`${group}.${value}`)}</StatusPill>
  );
}

/** A register filter over the values that occur, worded from `group`. */
export function filterOf<Row>(
  words: Words,
  key: string,
  label: string,
  rows: readonly Row[],
  valueOf: (row: Row) => string,
  group?: string,
  name?: (value: string) => string,
): RegisterFilter<Row> {
  const values = [...new Set(rows.map(valueOf))].sort();
  return {
    key,
    label,
    valueOf,
    options: values.map((value) => ({
      value,
      label: name ? name(value) : group ? words.word(`${group}.${value}`) : value,
    })),
  };
}

/** A titled part of a page. */
export function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{title}</h2>
      {children}
    </section>
  );
}

const minuteNow = (): number =>
  minutesOfDay(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: DEFAULT_TIME_ZONE,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()),
  );

/** The minute of today on site, moving while the page is open. */
export function useSiteMinute(): number {
  const [minute, setMinute] = useState(minuteNow);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setMinute(minuteNow());
    }, 30_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  return minute;
}
