import type { SubmittalResponse, SubmittalState } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';

const TONES: Record<SubmittalState, BadgeTone> = {
  draft: 'neutral',
  submitted: 'info',
  in_review: 'info',
  returned: 'warning',
  rejected: 'danger',
  approved: 'success',
  approved_with_comments: 'success',
  withdrawn: 'neutral',
};

/** The review code, when there is one, stays with the state: "B · Approved with comments". */
export function SubmittalStateBadge({
  state,
  outcomeCode,
}: Pick<SubmittalResponse, 'state' | 'outcomeCode'>) {
  const { t } = useTranslation('document-control');
  return (
    <Badge tone={TONES[state]}>
      {/* One text node with one separator: the badge spaces its children apart. */}
      <span>
        {outcomeCode !== null && (
          <>
            <bdi>{outcomeCode}</bdi> ·{' '}
          </>
        )}
        {t(`submittals.state.${state}`)}
      </span>
    </Badge>
  );
}

/** The title in the reader's language, or the one there is. */
export function useSubmittalTitle() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ titleEn, titleAr, ref }: Pick<SubmittalResponse, 'titleEn' | 'titleAr' | 'ref'>) =>
    (isArabic ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? ref ?? '–';
}

/** Several names, joined as the reader's language joins a list. */
export function useNameList() {
  const { locale } = useFormatters();
  return (names: readonly string[]) =>
    new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
}

/** The company that has to act: the open step's while in review, else the one that holds it. */
export function useHolder() {
  const list = useNameList();
  return (submittal: SubmittalResponse): string => {
    const open = submittal.reviewSteps.filter((step) => step.status === 'open');
    const names = open.flatMap((step) => step.organisationName ?? []);
    return names.length > 0 ? list([...new Set(names)]) : submittal.ownerOrganisationName;
  };
}
