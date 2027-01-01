import type { MeetingCompanyName, MeetingResponse } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useLanguage } from '../../i18n/use-language';

const TONES: Readonly<Record<MeetingResponse['status'], BadgeTone>> = {
  scheduled: 'neutral',
  agenda_issued: 'info',
  in_progress: 'warning',
  held: 'success',
  cancelled: 'danger',
};

export function MeetingStatusBadge({ status }: { readonly status: MeetingResponse['status'] }) {
  const { t } = useTranslation('meetings');
  return <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>;
}

/** The title in the reader's language, or in the one it was written in. */
export function useLocalTitle() {
  const language = useLanguage();
  const { t } = useTranslation('meetings');
  return ({ titleEn, titleAr }: { titleEn: string | null; titleAr: string | null }): string =>
    (language === 'ar' ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? t('untitled');
}

export function useCompanyName() {
  const language = useLanguage();
  return ({ nameEn, nameAr }: MeetingCompanyName): string =>
    language === 'ar' ? (nameAr ?? nameEn) : nameEn;
}
