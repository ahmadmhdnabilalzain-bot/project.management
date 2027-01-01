import type { Variation, VariationStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';

const TONES: Record<VariationStatus, BadgeTone> = {
  draft: 'neutral',
  notified: 'info',
  proposal_submitted: 'info',
  under_assessment: 'info',
  awaiting_owner: 'warning',
  approved: 'success',
  rejected: 'danger',
  returned: 'warning',
  withdrawn: 'neutral',
};

export function StatusBadge({ status }: { readonly status: VariationStatus }) {
  const { t } = useTranslation('variations');
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}

/** The title in the reader's language, else the one that was written. */
export function useTitleOf() {
  const language = useLanguage();
  return ({ titleEn, titleAr }: Pick<Variation, 'titleEn' | 'titleAr'>): string =>
    (language === 'ar' ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? '';
}
