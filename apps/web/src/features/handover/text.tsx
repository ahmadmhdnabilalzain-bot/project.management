import type { CloseoutStatus, HandoverCompany, TocStatus } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';
import { useLanguage } from '../../i18n/use-language';

const ITEM_TONES: Readonly<Record<CloseoutStatus, BadgeTone>> = {
  draft: 'neutral',
  in_review: 'info',
  returned: 'danger',
  reopened: 'warning',
  accepted: 'success',
  waived: 'neutral',
  not_applicable: 'neutral',
};

const TOC_TONES: Readonly<Record<TocStatus, BadgeTone>> = {
  draft: 'neutral',
  requested: 'info',
  under_inspection: 'warning',
  recommended: 'info',
  certified: 'success',
  refused: 'danger',
  withdrawn: 'neutral',
};

export function ItemStatusBadge({ status }: { readonly status: CloseoutStatus }) {
  const { t } = useTranslation('handover');
  return <Badge tone={ITEM_TONES[status]}>{t(`itemStatus.${status}`)}</Badge>;
}

export function CertificateStatusBadge({ status }: { readonly status: TocStatus }) {
  const { t } = useTranslation('handover');
  return <Badge tone={TOC_TONES[status]}>{t(`certificateStatus.${status}`)}</Badge>;
}

/** The title in the reader's language, or in the one it was written in. */
export function useLocalTitle() {
  const language = useLanguage();
  return ({ titleEn, titleAr }: { titleEn: string | null; titleAr: string | null }) =>
    (language === 'ar' ? (titleAr ?? titleEn) : (titleEn ?? titleAr)) ?? null;
}

export function useCompanyName() {
  const language = useLanguage();
  return ({ name, nameAr }: HandoverCompany): string =>
    language === 'ar' ? (nameAr ?? name) : name;
}

/** A calendar date as the server keeps it, `YYYY-MM-DD`, with no time zone to shift it. */
export function useDay() {
  const format = useFormatters();
  return (day: string): string => format.date(new Date(`${day}T00:00:00.000Z`));
}
