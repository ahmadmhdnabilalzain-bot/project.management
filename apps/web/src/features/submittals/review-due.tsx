import { useTranslation } from 'react-i18next';
import { Badge } from '../../components/ui';

/** How long is left of a review, or how far past it is. */
export function DaysLeft({ days }: { readonly days: number }) {
  const { t } = useTranslation('document-control');
  if (days < 0) return <Badge tone="danger">{t('submittals.lateBy', { count: -days })}</Badge>;
  return (
    <Badge tone={days <= 2 ? 'warning' : 'neutral'}>
      {days === 0 ? t('submittals.review.today') : t('submittals.review.left', { count: days })}
    </Badge>
  );
}
