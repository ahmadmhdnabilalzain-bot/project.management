import type { PaymentClaim, PaymentClaimStage } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Badge, type BadgeTone } from '../../components/ui';
import { useFormatters } from '../../i18n/use-formatters';

const TONES: Record<PaymentClaimStage, BadgeTone> = {
  draft: 'neutral',
  submitted: 'info',
  under_review: 'info',
  certified: 'info',
  client_query: 'warning',
  client_approved: 'info',
  returned: 'warning',
  paid: 'success',
};

export function StageBadge({ stage }: { readonly stage: PaymentClaimStage }) {
  const { t } = useTranslation('payment-claims');
  return <Badge tone={TONES[stage]}>{t(`stage.${stage}`)}</Badge>;
}

/** A day without a time, shown as that day wherever the reader is. */
export function useDay() {
  const format = useFormatters();
  return (day: string) => format.date(new Date(`${day}T00:00:00Z`));
}

/** Days past the due date, as the server counts them. Nothing is shown when not late. */
export function Delay({ days }: { readonly days: number }) {
  const { t } = useTranslation('payment-claims');
  return days > 0 ? <Badge tone="danger">{t('daysLate', { count: days })}</Badge> : null;
}

/** The company whose turn it is; nobody's once paid. */
export function useHolderName() {
  const { i18n } = useTranslation();
  return (holder: PaymentClaim['holder']) =>
    holder === null ? '–' : companyName(holder, i18n.resolvedLanguage);
}

export const companyName = (
  company: { readonly organisationName: string; readonly organisationNameAr: string | null },
  language: string | undefined,
): string => (language === 'ar' ? company.organisationNameAr : null) ?? company.organisationName;
