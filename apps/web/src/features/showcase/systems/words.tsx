/** How a requirement, an offered value and a date read, in the language of the page. */
import type { MakerStanding, OfferedValue, Requirement, Verdict } from '@pm/spec-compare';
import { useTranslation } from 'react-i18next';
import type { BadgeTone } from '../../../components/ui/badge';
import { DEFAULT_LANGUAGE, isLanguage } from '../../../i18n/resources';
import { useFormatters } from '../../../i18n/use-formatters';
import { asDate } from '../seed';
import { useViewer } from '../viewer';
import { SIDE_ACTOR, type Actor, type State } from './model';

export const VERDICT_TONE: Record<Verdict, BadgeTone> = {
  complies: 'success',
  better: 'success',
  deviates: 'danger',
  missing: 'warning',
  judge: 'info',
};

export const STATE_TONE: Record<State, BadgeTone> = {
  not_submitted: 'neutral',
  in_review: 'info',
  incomplete: 'warning',
  revise: 'warning',
  rejected: 'danger',
  with_developer: 'info',
  approved_comments: 'success',
  approved: 'success',
};

export const MAKER_TONE: Record<MakerStanding, BadgeTone> = {
  listed: 'success',
  equal_proposed: 'warning',
  not_listed: 'danger',
  not_stated: 'warning',
};

/** Units that are words; symbols such as mm or kVA read the same in Arabic. */
const WORD_UNITS_AR: Readonly<Record<string, string>> = {
  loops: 'حلقات',
  devices: 'جهازاً',
  doors: 'أبواب',
  events: 'حدث',
  years: 'سنوات',
  months: 'شهراً',
  cycles: 'دورة',
  zones: 'منطقة',
  grade: 'درجة',
  units: 'وحدات',
};

export function useWords() {
  const { t, i18n } = useTranslation('showcase-systems');
  const format = useFormatters();
  const viewer = useViewer();
  const language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
  const unitOf = (unit: string) => (language === 'ar' ? (WORD_UNITS_AR[unit] ?? unit) : unit);
  /** A figure with its unit, isolated so that Arabic text around it does not reorder them. */
  const amount = (value: number, unit: string) =>
    unit === 'IP'
      ? `\u2068IP${String(value)}\u2069`
      : `\u2068${format.number(value, { maximumFractionDigits: 3 })} ${unitOf(unit)}\u2069`;
  const isolated = (text: string) => `\u2068${text}\u2069`;
  const date = (day: string) => format.date(asDate(day));

  const required = (rule: Requirement): string => {
    switch (rule.kind) {
      case 'at_least':
      case 'at_most':
      case 'equal':
        return t(`rule.${rule.kind}`, { value: amount(rule.value, rule.unit) });
      case 'between':
        return t('rule.between', {
          min: amount(rule.min, rule.unit),
          max: amount(rule.max, rule.unit),
        });
      case 'one_of':
        return rule.options.map(isolated).join(t('rule.or'));
      case 'yes_no':
        return rule.expected ? t('rule.yes') : t('rule.no');
      case 'standard':
        return t(rule.match === 'all' ? 'rule.allOf' : 'rule.anyOf', {
          list: rule.standards.map(isolated).join(t(rule.match === 'all' ? 'rule.and' : 'rule.or')),
        });
      case 'judged':
        return t('rule.judged');
    }
  };

  const offered = (value: OfferedValue | undefined): string => {
    if (value?.number !== undefined) return amount(value.number, value.unit ?? '');
    if (value?.yes !== undefined) return value.yes ? t('offer.yes') : t('offer.no');
    if (value?.standards !== undefined) return value.standards.map(isolated).join(t('rule.and'));
    if (value?.text !== undefined) return isolated(value.text);
    return t('offer.nothing');
  };

  /** "12 days late", "in 5 days" or "today". */
  const distance = (days: number): string => {
    if (days < 0) return t('late', { number: format.number(-days) });
    return days === 0 ? t('dueToday') : t('dueIn', { number: format.number(days) });
  };

  const actor = (who: Actor): string => {
    const name = t(`actor.${who}`);
    return viewer && SIDE_ACTOR[viewer.side] === who ? t('you', { who: name }) : name;
  };

  return {
    t,
    language,
    number: format.number.bind(format),
    date,
    required,
    offered,
    distance,
    actor,
    /** The Arabic text on an Arabic page, the English one otherwise. */
    pick: (en: string, ar: string) => (language === 'ar' ? ar : en),
  };
}

/** Below this width the tables put their second facts under the first, so that none is cut off. */
export const NARROW_QUERY = '(max-width: 1179px)';
