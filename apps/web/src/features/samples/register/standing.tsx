import type { ApprovedSample } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge } from '../../../components/ui';
import { useLocalName } from '../names';

const TONE = { current: 'success', superseded: 'neutral', withdrawn: 'danger' } as const;

export function Standing({ status }: { readonly status: ApprovedSample['status'] }) {
  const { t } = useTranslation('document-control');
  return <Badge tone={TONE[status]}>{t(`approved.status.${status}`)}</Badge>;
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
