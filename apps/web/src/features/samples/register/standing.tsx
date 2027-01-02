import type { ApprovedSample } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../../components/ui';
import { useFormatters } from '../../../i18n/use-formatters';
import { useLocalName } from '../names';

const TONE = { current: 'success', superseded: 'neutral', withdrawn: 'danger' } as const;

export function Standing({ status }: { readonly status: ApprovedSample['status'] }) {
  const { t } = useTranslation('document-control');
  return <Badge tone={TONE[status]}>{t(`approved.status.${status}`)}</Badge>;
}

const OUTCOME_TONE = { approved: 'success', approved_with_comments: 'warning' } as const;

/** With which code it was approved, by whom and when. */
export function Approval({ version }: { readonly version: ApprovedSample['current'] }) {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  const format = useFormatters();
  return (
    <div className="flex flex-col items-start gap-1">
      <Badge tone={OUTCOME_TONE[version.outcome]}>
        {`${t('approved.codeOf', { letter: version.outcomeLetter })} · ${t(`approved.outcome.${version.outcome}`)}`}
      </Badge>
      <span className="text-sm text-text-muted">
        <bdi>{name(version.approvedBy)}</bdi> · {format.date(new Date(version.approvedAt))}
      </span>
    </div>
  );
}

/** The material's name in the reader's language, or the other one where only that was entered. */
export function useMaterialName() {
  const { i18n } = useTranslation();
  const isArabic = i18n.resolvedLanguage === 'ar';
  return ({ materialNameEn, materialNameAr }: ApprovedSample['current']) =>
    (isArabic ? materialNameAr : materialNameEn) ?? materialNameEn ?? materialNameAr;
}

/** Where the approval holds, in one line. */
export function usePlacesText() {
  const { t } = useTranslation('document-control');
  const name = useLocalName();
  return (entry: Pick<ApprovedSample, 'appliesProjectWide' | 'locations'>) =>
    entry.appliesProjectWide
      ? t('sample.field.appliesProjectWide')
      : entry.locations.map(name).join(t('sample.listSeparator'));
}
