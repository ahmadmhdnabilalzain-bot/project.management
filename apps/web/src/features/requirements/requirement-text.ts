import type { RequirementClause } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { DISCIPLINE_CODES, DISCIPLINES } from '../document-control/disciplines';

/** A number or a code that keeps its written order inside right-to-left text. */
export const ltr = (text: string) => `\u2066${text}\u2069`;

/** The Arabic of a pair on an Arabic screen, the English otherwise. */
export function usePick(): (pair: { readonly en: string; readonly ar: string }) => string {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return (pair) => (isArabic ? pair.ar : pair.en);
}

/** The disciplines a system can be given, by the usual code of each; `current` is kept if unusual. */
export function useDisciplineOptions(current: string): { value: string; label: string }[] {
  const { t } = useTranslation('document-control');
  const known = DISCIPLINES.map((key) => ({
    value: (DISCIPLINE_CODES[key][2] ?? DISCIPLINE_CODES[key][0]).toUpperCase(),
    label: t(`discipline.${key}`),
  }));
  const isOther = current !== '' && !known.some((option) => option.value === current);
  return isOther ? [...known, { value: current, label: current }] : known;
}

/** What a clause asks for, in one line. */
export function useCriterion(): (clause: RequirementClause) => string {
  const { t } = useTranslation('document-control');
  return (clause) => {
    switch (clause.kind) {
      case 'at_least':
      case 'at_most':
      case 'equal':
        return t(`requirements.criterion.${clause.kind}`, {
          value: String(clause.value),
          unit: clause.unit,
        });
      case 'between':
        return t('requirements.criterion.between', {
          min: String(clause.min),
          max: String(clause.max),
          unit: clause.unit,
        });
      case 'one_of':
        return t('requirements.criterion.one_of', { list: clause.options.join(' · ') });
      case 'yes_no':
        return t(`requirements.criterion.${clause.expected ? 'yes' : 'no'}`);
      case 'standard':
        return t(`requirements.criterion.standard_${clause.match}`, {
          list: clause.standards.join(' · '),
        });
      case 'judged':
        return t('requirements.criterion.judged');
    }
  };
}
